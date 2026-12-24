"""LESICHI Telegram worker. One persistent PostgreSQL session per bot."""
import argparse
import http.client
import json
import logging
import os
import signal
import threading
import time

LOCK = 671002418001
INTERVAL = 3
MUTEX = threading.Lock()
STOP = threading.Event()
STATE = "select bot_id, next_update from lesichi_telegram.bot_state where singleton"
CLAIM = """
with candidate as (
  select n.event_key,n.profile_id,n.chat_id,n.message
  from lesichi_telegram.due_notices(%s,now()) n
  left join lesichi_telegram.deliveries d using(event_key,profile_id)
  where d.event_key is null or (d.status='retry' and d.retry_at<=now())
  order by n.event_key,n.profile_id limit 1
), claimed as (
  insert into lesichi_telegram.deliveries(event_key,profile_id,status)
  select event_key,profile_id,'sending' from candidate
  on conflict(event_key,profile_id) do update
    set status='sending',attempted_at=now(),retry_at=null
    where deliveries.status='retry' and deliveries.retry_at<=now()
  returning event_key,profile_id
)
select c.* from candidate c join claimed using(event_key,profile_id)
"""
FINISH = """
update lesichi_telegram.deliveries set status=%s,
 retry_at=now()+make_interval(secs=>%s::integer)
where event_key=%s and profile_id=%s and status='sending'
"""


def api(method, **params):
    conn = http.client.HTTPSConnection("api.telegram.org", timeout=params.get("timeout", 0)+10)
    try:
        conn.request("POST", "/bot"+os.environ["BOT_TOKEN"]+"/"+method,
                     json.dumps(params), {"Content-Type": "application/json"})
        response = conn.getresponse()
        return response.status, json.loads(response.read())
    finally:
        conn.close()


MENU = {"keyboard": [["📅 Мои встречи", "🎟 Баланс"],
                     ["🗓 Расписание", "💬 Поддержка"], ["⚙️ Настройки"]],
        "resize_keyboard": True}


def send(chat, message, *, command=False):
    try:
        code, result = api("sendMessage", chat_id=chat, text=message,
                           link_preview_options={"is_disabled": True},
                           **({"reply_markup": MENU} if command else {}))
        if code == 200 and result.get("ok") is True:
            return "sent", None
        if code == 429:
            return "retry", max(1, int(result.get("parameters", {}).get("retry_after", 60)))
        if 400 <= code < 500:
            return "failed", None
    except Exception:
        pass  # The request may have succeeded. Never replay an ambiguous send.
    return "unknown", None


def accept(db, bot, offset, update):
    uid = update["update_id"]
    if uid < offset:
        return offset, None
    msg = update.get("message", {})
    chat = msg.get("chat", {})
    answer = None
    with MUTEX, db.transaction():
        if chat.get("type") == "private":
            if msg.get("from", {}).get("id") == chat.get("id"):
                answer = db.execute("select lesichi_telegram.post_route(%s,%s::jsonb)",
                                    (bot, json.dumps(msg))).fetchone()[0]
            if answer is None and msg.get("text"):
                answer = db.execute("select lesichi_telegram.handle_message(%s,%s,%s)",
                                    (bot, chat["id"], msg["text"])).fetchone()[0]
        if db.execute("""update lesichi_telegram.bot_state set next_update=%s
                        where singleton and bot_id=%s and next_update=%s""",
                      (uid+1, bot, offset)).rowcount != 1:
            raise RuntimeError("Bot state changed")
    return uid+1, (chat["id"], answer) if answer else None


def poll(db, bot, offset, done):
    try:
        while not STOP.is_set():
            code, result = api("getUpdates", offset=offset, timeout=20,
                               allowed_updates=["message"], limit=20)
            if code == 429:
                STOP.wait(max(1, int(result.get("parameters", {}).get("retry_after", 60))))
                continue
            if code != 200 or not result.get("ok"):
                logging.error("getUpdates HTTP %s", code)
                return
            for update in result["result"]:
                if STOP.is_set():
                    return
                offset, reply = accept(db, bot, offset, update)
                if reply and isinstance(reply[1], dict):
                    # Only dispatch once the confirmation and the Telegram offset are committed.
                    with MUTEX:
                        db.execute("select lesichi_telegram.post_deliver(%s,%s::jsonb)",
                                   (bot, json.dumps(reply[1])))
                    continue
                if reply:
                    status, delay = send(*reply, command=True)
                    if status == "retry" and not STOP.wait(delay):
                        status, _ = send(*reply, command=True)
                    if status != "sent":
                        logging.warning("Command response %s", status)
    except Exception as exc:
        logging.error("Polling stopped (%s)", type(exc).__name__)
    finally:
        done.set()


def dispatch(db, bot):
    for _ in range(20):
        if STOP.is_set():
            return
        with MUTEX:
            row = db.execute(CLAIM, (bot,)).fetchone()
        if not row:
            return
        key, profile, chat, message = row
        status, delay = send(chat, message)
        with MUTEX:
            db.execute(FINISH, (status, delay, key, profile))
        if status != "sent":
            logging.warning("Notice %s", status)
        if delay:
            return


def run(check):
    import psycopg
    from psycopg.conninfo import conninfo_to_dict
    config = conninfo_to_dict(os.environ["DATABASE_URL"])
    if config.get("port", os.getenv("PGPORT", "5432")) != "5432":
        raise RuntimeError("Use direct or session mode on 5432")
    with psycopg.connect(os.environ["DATABASE_URL"], autocommit=True,
                         connect_timeout=10, prepare_threshold=None, keepalives=1,
                         keepalives_idle=30, keepalives_interval=10, keepalives_count=3,
                         sslmode="verify-full") as db:
        db.execute("set statement_timeout='10s'")
        code, info = api("getMe")
        if code != 200 or not info.get("ok"):
            raise RuntimeError("getMe failed")
        bot = info["result"]["id"]
        code, hook = api("getWebhookInfo")
        if code != 200 or not hook.get("ok") or hook["result"]["url"]:
            raise RuntimeError("Check webhook configuration")
        if not check and not db.execute("select pg_try_advisory_lock(%s)", (LOCK,)).fetchone()[0]:
            raise RuntimeError("Another worker owns the lock")
        state = db.execute(STATE).fetchone()
        if not state or state[0] != bot:
            raise RuntimeError("Bot does not match linked database")
        db.execute("select count(*) from lesichi_telegram.due_notices(%s,now())", (bot,))
        db.execute("select lesichi_telegram.post_route(%s,'{}'::jsonb)", (bot,))
        if check:
            print("Bot identity, webhook and database read checks OK")
            return
        done = threading.Event()
        thread = threading.Thread(target=poll, args=(db, bot, state[1], done), daemon=True)
        thread.start()
        logging.info("Telegram worker started")
        cleanup = 0
        try:
            while not STOP.is_set() and not done.is_set():
                if time.monotonic() >= cleanup:
                    with MUTEX:
                        db.execute("""update lesichi_telegram.deliveries set status='unknown'
                                where status='sending' and attempted_at<now()-interval '10 minutes'""")
                    cleanup = time.monotonic()+60
                dispatch(db, bot)
                done.wait(INTERVAL)
            if done.is_set() and not STOP.is_set():
                raise RuntimeError("Polling stopped")
        finally:
            STOP.set()
            thread.join(35)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO)
    for sig in (signal.SIGINT, signal.SIGTERM):
        signal.signal(sig, lambda *_: STOP.set())
    try:
        run(args.check)
    except Exception as error:
        logging.error("Worker stopped (%s). Check credentials, TLS, session and lock.",
                      type(error).__name__)
        raise SystemExit(1) from None
