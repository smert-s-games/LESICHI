import os
import subprocess
import time
from pathlib import Path


if os.getenv("PGHOST") != "127.0.0.1" or os.getenv("PGDATABASE") != "lesichi_test":
    raise SystemExit("This check requires a disposable PostgreSQL database at 127.0.0.1/lesichi_test.")

PSQL = ["psql", "-XqAt", "-v", "ON_ERROR_STOP=1"]
ROOT = Path(__file__).resolve().parents[1]
FIRST = "10000000-0000-4000-8000-000000000001"
SECOND = "10000000-0000-4000-8000-000000000002"
MEETING = "20000000-0000-4000-8000-000000000001"


def sql(statement):
    result = subprocess.run(PSQL, input=statement, text=True, capture_output=True, timeout=15)
    if result.returncode:
        raise RuntimeError(result.stderr.strip())
    return result.stdout.strip()


def as_member(uid, statement):
    return f"set role authenticated; select set_config('request.jwt.claim.sub', '{uid}', false); {statement}"


def book(uid):
    return as_member(uid, f"select public.book_session('{MEETING}');")


def start_request(label, statement):
    return subprocess.Popen(
        [*PSQL, "-c", statement], text=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        env={**os.environ, "PGAPPNAME": label},
    )


def wait_for_activity(label, condition):
    until = time.monotonic() + 4
    while time.monotonic() < until:
        if sql(f"select exists(select 1 from pg_stat_activity where application_name = '{label}' and {condition});") == "t":
            return
        time.sleep(0.05)
    raise RuntimeError(f"Did not observe {label} in the expected wait state")


sql("""
create role anon nologin;
create role authenticated nologin;
create schema auth;
create publication supabase_realtime;
create table auth.users (
  id uuid primary key, email text, email_confirmed_at timestamptz, raw_user_meta_data jsonb
);
create function auth.uid() returns uuid
  language sql stable
  as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant usage on schema auth to authenticated, anon;
create schema storage;
create table storage.buckets (
  id text primary key, name text not null, public boolean not null, file_size_limit bigint, allowed_mime_types text[]
);
create table storage.objects (
  bucket_id text references storage.buckets, name text not null, owner_id text, primary key (bucket_id, name)
);
alter table storage.objects enable row level security;
grant usage on schema storage to authenticated, anon;
grant select,insert,update,delete on storage.objects to authenticated;
create function storage.allow_only_operation(name text) returns boolean language sql stable
  as $$ select current_setting('storage.operation', true) = name $$;
create function storage.allow_any_operation(names text[]) returns boolean language sql stable
  as $$ select current_setting('storage.operation', true) = any(names) $$;
""")

sql_dir = ROOT / "supabase"
for name in ("schema.sql", "rebook.sql", "admin.sql", "speakers.sql", "hardening.sql", "schedule.sql"):
    sql((sql_dir / name).read_text(encoding="utf-8"))
for migration in sorted((sql_dir / "migrations").glob("*.sql")):
    sql(migration.read_text(encoding="utf-8"))

# Match the Data API table privileges used by the production flows. RLS still applies.
sql("""
grant select on public.profiles, public.bookings, public.user_packages, public.packages to authenticated;
grant select, update on public.leads, public.payments to authenticated;
grant update on public.user_packages to authenticated;
grant select, insert, update on public.sessions, public.session_links to authenticated;
""")

sql(f"""
insert into auth.users (id,email) values ('{FIRST}','first@example.invalid'), ('{SECOND}','second@example.invalid');
insert into public.user_packages (user_id,sessions_total,sessions_left)
  values ('{FIRST}',1,1), ('{SECOND}',1,1);
insert into public.sessions (id,title,starts_at,max_participants)
  values ('{MEETING}','Final seat',now()+interval '1 day',1);
""")

first = start_request("booking-first", "begin; " + book(FIRST) + " select pg_sleep(8); commit;")
second = None
try:
    wait_for_activity("booking-first", "wait_event = 'PgSleep'")
    second = start_request("booking-second", book(SECOND))
    wait_for_activity("booking-second", "wait_event_type = 'Lock'")
    _, first_error = first.communicate(timeout=12)
    _, second_error = second.communicate(timeout=12)
    if first.returncode or second.returncode == 0 or "no seats" not in second_error:
        raise RuntimeError(f"Expected one successful booking and one full meeting error. {first_error} {second_error}")
finally:
    for process in (first, second):
        if process is not None and process.poll() is None:
            process.kill()
            process.communicate()


def check_state(winner, first_credits, second_credits):
    state = sql(f"""
    select b.user_id, a.sessions_left, c.sessions_left
    from public.bookings b, public.user_packages a, public.user_packages c
    where b.session_id = '{MEETING}' and b.status = 'booked' and a.user_id = '{FIRST}' and c.user_id = '{SECOND}';
    """)
    if state != f"{winner}|{first_credits}|{second_credits}":
        raise RuntimeError(f"Unexpected booking and balances: {state}")


check_state(FIRST, 0, 1)
booking_id = sql(f"select id from public.bookings where session_id = '{MEETING}' and user_id = '{FIRST}';")
sql(as_member(FIRST, f"select public.cancel_booking('{booking_id}');"))
sql(book(SECOND))
check_state(SECOND, 1, 0)
print("Two concurrent requests: one booking and one debit. Cancellation returned the seat and the credit.")

ORDER = "30000000-0000-4000-8000-000000000001"
BILLING_MEETING = "20000000-0000-4000-8000-000000000002"
sql(f"""
insert into public.packages (code,title,sessions_count,price_byn)
  values ('qa-checkout','Test checkout',4,90);
insert into public.sessions (id,title,starts_at,max_participants)
  values ('{BILLING_MEETING}','Test refund',now()+interval '1 day',1);
update public.user_packages set sessions_left = 0 where user_id = '{FIRST}';
""")
request = as_member(FIRST, f"select public.create_order('qa-checkout',90,4,'{ORDER}');")
for _ in range(2):
    if sql(request).splitlines()[-1] != ORDER:
        raise RuntimeError("Retry did not return the original order")
if sql(f"select amount_byn, sessions_count, status from public.payments where id = '{ORDER}';") != "90.00|4|pending":
    raise RuntimeError("Order did not preserve the agreed price and package")
sql(f"""
update public.packages set price_byn = 99, sessions_count = 6 where code = 'qa-checkout';
update public.payments set status = 'paid' where id = '{ORDER}';
update public.payments set status = 'paid' where id = '{ORDER}';
""")
if sql(f"select sessions_total, sessions_left from public.user_packages where payment_id = '{ORDER}';") != "4|4":
    raise RuntimeError("Payment did not grant exactly one package with the order's original credits")
booking_id = sql(as_member(FIRST, f"select public.book_session('{BILLING_MEETING}');")).splitlines()[-1]
sql(f"update public.payments set status = 'refunded' where id = '{ORDER}';")
sql(as_member(FIRST, f"select public.cancel_booking('{booking_id}');"))
if sql(f"select sessions_left from public.user_packages where payment_id = '{ORDER}';") != "0":
    raise RuntimeError("Cancelling a booking restored credit from a refunded order")
print("Order retries, original price and quantity, one credit grant, and refund followed by cancellation passed.")

sql((ROOT / "scripts" / "check_telegram.sql").read_text(encoding="utf-8"))
print("CRM flow and Telegram passed: inquiry, registration, booking, room access, attendance, payment, reminders and deduplication.")

sql((ROOT / "scripts" / "check_support.sql").read_text(encoding="utf-8"))
print("Support passed: CRM history, role isolation, question statuses, customer directory, two-way chat, idempotency and Telegram links.")

sql((ROOT / "scripts" / "check_customer_tools.sql").read_text(encoding="utf-8"))
print("Customer tools passed: private unread counters, live publication, CRM totals and edits.")

sql((ROOT / "scripts" / "check_speaker_accounts.sql").read_text(encoding="utf-8"))
print("Speaker role passed: confirmed account binding, assigned lessons, participant rosters, isolation and revocation.")

sql((ROOT / "scripts" / "check_community_profiles.sql").read_text(encoding="utf-8"))
print("Community profiles passed: private defaults, sharing, avatar access, roster links and moderation.")

sql((ROOT / "scripts" / "check_community_social.sql").read_text(encoding="utf-8"))
print("Community social passed: profile setup, badges, friend request consent and privacy.")

sql((ROOT / "scripts" / "check_achievement_progress.sql").read_text(encoding="utf-8"))
print("Achievement progress passed: the catalogue, verified activity, partial progress and visibility.")

sql((ROOT / "scripts" / "check_crm_user_management.sql").read_text(encoding="utf-8"))
print("CRM users passed: server-side search, filters, archive, protected accounts and deletion.")
