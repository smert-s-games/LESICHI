import os
import subprocess
import time
import uuid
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


def expect_error(statement, message):
    try:
        sql(statement)
    except RuntimeError as error:
        if message in str(error):
            return
        raise
    raise RuntimeError(f"Expected database error: {message}")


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
create role service_role nologin;
create schema auth;
create publication supabase_realtime;
create table auth.users (
  id uuid primary key, email text, email_confirmed_at timestamptz, raw_user_meta_data jsonb
);
create function auth.uid() returns uuid
  language sql stable
  as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create function auth.jwt() returns jsonb
  language sql stable
  as $$ select nullif(current_setting('request.jwt.claims', true), '')::jsonb $$;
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

bootstrap = subprocess.run([ROOT / "scripts" / "bootstrap_database.sh"],
                           text=True, capture_output=True, timeout=30)
if bootstrap.returncode:
    raise RuntimeError(bootstrap.stderr.strip())

# Match the Data API table privileges used by the production flows. RLS still applies.
sql("""
grant select on public.profiles, public.bookings, public.user_packages, public.packages to authenticated;
grant select, update on public.leads to authenticated;
grant select on public.payments to authenticated;
grant select, insert, update on public.sessions, public.session_links to authenticated;
-- Emulate the existing Supabase grants required by the invoker view.
-- Only published session fields are needed. Do not grant anon access to bookings.
grant select (id,title,room,speaker_name,speaker_id,starts_at,duration_min,
              max_participants,status,created_at,level) on public.sessions to anon;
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
cancel = as_member(FIRST, f"select public.cancel_booking('{booking_id}');")
for hours in (6, 12):
    expect_error(
        f"begin; update public.sessions set starts_at = now() + interval '{hours} hours' where id = '{MEETING}'; "
        + cancel,
        "too late to cancel",
    )
    check_state(FIRST, 0, 1)

first = start_request(
    "cancel-first",
    f"begin; update public.sessions set starts_at = now() + interval '12 hours 1 minute' where id = '{MEETING}'; "
    + cancel + " select pg_sleep(8); commit;",
)
second = None
try:
    wait_for_activity("cancel-first", "wait_event = 'PgSleep'")
    second = start_request("cancel-second", cancel)
    wait_for_activity("cancel-second", "wait_event_type = 'Lock'")
    _, first_error = first.communicate(timeout=12)
    _, second_error = second.communicate(timeout=12)
    if first.returncode or second.returncode == 0 or "not booked" not in second_error:
        raise RuntimeError(f"Expected one successful cancellation and one already cancelled error. {first_error} {second_error}")
finally:
    for process in (first, second):
        if process is not None and process.poll() is None:
            process.kill()
            process.communicate()

sql(book(SECOND))
check_state(SECOND, 1, 0)
print("Concurrent requests: one booking and debit, one cancellation and refund. The 12-hour boundary is enforced.")

ORDER = "30000000-0000-4000-8000-000000000001"
BILLING_MEETING = "20000000-0000-4000-8000-000000000002"
SECOND_BILLING_MEETING = "20000000-0000-4000-8000-000000000003"
sql(f"""
insert into public.packages (code,title,sessions_count,price_byn)
  values ('qa-checkout','Test checkout',4,90);
insert into public.sessions (id,title,starts_at,max_participants)
  values ('{BILLING_MEETING}','Test refund',now()+interval '1 day',1),
         ('{SECOND_BILLING_MEETING}','Test cancellation',now()+interval '1 day',1);
insert into public.admin_users (user_id) values ('{SECOND}');
update public.user_packages set sessions_left = 0 where user_id = '{FIRST}';
""")
request = as_member(FIRST, f"select public.create_order('qa-checkout',90,4,'{ORDER}');")
for _ in range(2):
    if sql(request).splitlines()[-1] != ORDER:
        raise RuntimeError("Retry did not return the original order")
if sql(f"select amount_byn, sessions_count, status from public.payments where id = '{ORDER}';") != "90.00|4|pending":
    raise RuntimeError("Order did not preserve the agreed price and package")
def change_payment(previous, status, correction=False, legacy_balance=None):
    balance = "null" if legacy_balance is None else str(legacy_balance)
    return (f"select public.admin_change_payment_status('{ORDER}', '{previous}', '{status}', "
            f"{str(correction).lower()}, 'Test status change', {balance});")


def check_balance(expected):
    state = sql(f"select sessions_total, sessions_left from public.user_packages where payment_id = '{ORDER}';")
    if state != f"4|{expected}":
        raise RuntimeError(f"Unexpected checkout package: {state}, expected 4|{expected}")


sql("update public.packages set price_byn = 99, sessions_count = 6 where code = 'qa-checkout';")
expect_error(as_member(FIRST, change_payment("pending", "paid")), "Требуются права администратора")
expect_error(as_member(SECOND, f"update public.payments set status='paid' where id='{ORDER}';"), "permission denied")
expect_error(as_member(SECOND, change_payment("pending", "refunded")), "переход статуса недоступен")
for _ in range(2):
    sql(as_member(SECOND, change_payment("pending", "paid")))
check_balance(4)

booking_id = sql(as_member(FIRST, f"select public.book_session('{BILLING_MEETING}');")).splitlines()[-1]
cancelled_booking_id = sql(as_member(FIRST, f"select public.book_session('{SECOND_BILLING_MEETING}');")).splitlines()[-1]
check_balance(2)
expect_error(as_member(SECOND, change_payment("paid", "failed")), "переход статуса недоступен")
expect_error(as_member(SECOND, change_payment("pending", "failed")), "Статус заказа изменился")
sql(as_member(SECOND, change_payment("paid", "failed", correction=True)))
check_balance(0)
sql(as_member(FIRST, f"select public.cancel_booking('{cancelled_booking_id}');"))
check_balance(0)
for _ in range(2):
    sql(as_member(SECOND, change_payment("failed", "paid", correction=True)))
check_balance(3)

sql(as_member(SECOND, change_payment("paid", "refunded")))
sql(as_member(FIRST, f"select public.cancel_booking('{booking_id}');"))
check_balance(0)
sql(as_member(SECOND, change_payment("refunded", "paid", correction=True)))
check_balance(4)

# Emulate a pre-migration failed payment whose original balance was lost.
sql(as_member(SECOND, change_payment("paid", "failed", correction=True)))
sql(f"""
delete from lesichi_internal.held_payment_credits
where user_package_id in (select id from public.user_packages where payment_id = '{ORDER}');
""")
expect_error(as_member(SECOND, change_payment("failed", "paid", correction=True)), "нужен сверенный остаток")
expect_error(as_member(SECOND, change_payment("failed", "paid", correction=True, legacy_balance=5)), "от 0 до 4")
sql(as_member(SECOND, change_payment("failed", "paid", correction=True, legacy_balance=2)))
check_balance(2)
if sql(f"""
select count(*), count(*) filter (where changed_by = '{SECOND}' and reason = 'Test status change')
from lesichi_internal.payment_status_history where payment_id = '{ORDER}';
""") != "7|7":
    raise RuntimeError("Every actual status change must be logged exactly once")
sql(as_member(SECOND, change_payment("paid", "refunded")))
print("Payments passed: retries, authorization, corrections, refund, suspended cancellations, legacy balance and status history.")

sql((ROOT / "scripts" / "check_telegram.sql").read_text(encoding="utf-8"))
print("CRM flow and Telegram passed: historical inquiry and welcome credit, booking, room access, payment, reminders and deduplication.")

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

sql((ROOT / "scripts" / "check_purchase_promos.sql").read_text(encoding="utf-8"))
print("Purchase promos passed: quote snapshots, retry, discount isolation and use after refund.")

# The registration cohort is restricted to verified administrators.
expect_error(as_member(FIRST, "select public.admin_profile_conversion(30);"), "Требуются права администратора")
for days in (7, 30, 90):
    values = sql("begin; " + as_member(SECOND, f"""
    select set_config('request.jwt.claims', '{{"aal":"aal2"}}', true);
    select (report->>'profiles')::int >= (report->>'ordered')::int
       and (report->>'ordered')::int >= (report->>'paid')::int
       and (report->>'paid')::int >= 0
    from (select public.admin_profile_conversion({days}) as report) cohort;
    """) + " rollback;").splitlines()
    if values[-1] != "t":
        raise RuntimeError("Invalid new profile cohort")

# Activate MFA only inside this transaction and verify actual RPC and RLS behavior.
mfa_prefix = "begin; update lesichi_internal.admin_security_settings set require_mfa = true; "
mfa_suffix = " rollback;"
expect_error(mfa_prefix + as_member(SECOND, change_payment("refunded", "paid", correction=True)) + mfa_suffix,
             "Требуются права администратора")
mfa_checks = sql(mfa_prefix + as_member(SECOND, f"""
select set_config('request.jwt.claims', '{{"aal":"aal1"}}', true);
select public.is_admin(), exists (select 1 from public.payments where id = '{ORDER}');
select set_config('request.jwt.claims', '{{"aal":"aal2"}}', true);
select public.is_admin(), exists (select 1 from public.payments where id = '{ORDER}');
{change_payment("refunded", "paid", correction=True)}
""") + mfa_suffix).splitlines()
if mfa_checks[-4:] != ["f|f", '{"aal":"aal2"}', "t|t", ORDER]:
    raise RuntimeError(f"MFA must protect both the order table and admin RPC: {mfa_checks}")
non_admin = sql(mfa_prefix + as_member(FIRST, """
select set_config('request.jwt.claims', '{"aal":"aal2"}', true);
select public.is_admin();
""") + mfa_suffix).splitlines()
if non_admin[-1] != "f":
    raise RuntimeError("Two-factor login alone must not grant staff privileges")
print("Admin MFA passed: lower assurance denies cross-account data and writes; verified sessions keep role boundaries.")

sql((ROOT / "scripts" / "check_paid_sessions_and_leads.sql").read_text(encoding="utf-8"))
print("Paid sessions and legacy leads passed: historical credits, positive checkout, and browser access closed.")

sql((ROOT / "scripts" / "check_balance_history.sql").read_text(encoding="utf-8"))
print("Balance history passed: attribution, idempotency, stale balance protection, MFA and cancellation.")

sql((ROOT / "scripts" / "check_role_history_and_order_selection.sql").read_text(encoding="utf-8"))
print("Role history and order selection passed: admin-only audit, speaker reassignment, retained meeting, checkout and booking.")

sql((ROOT / "scripts" / "check_promo_limits_and_funnel.sql").read_text(encoding="utf-8"))
print("Campaign limits and customer funnel passed: expiry, usage, payment corrections, attribution and conversion cohorts.")

sql("""
insert into lesichi_internal.purchase_promos(code,discount_percent,max_uses)
values ('QA_RACE_LAST_SLOT',20,1);
""")
promo_first = as_member(FIRST, """
select public.create_promo_order('qa-checkout','QA_RACE_LAST_SLOT',99,6,20,79.20,
  '30000000-0000-4000-8000-000000000031');
""")
promo_second = as_member(SECOND, """
select public.create_promo_order('qa-checkout','QA_RACE_LAST_SLOT',99,6,20,79.20,
  '30000000-0000-4000-8000-000000000032');
""")
first = start_request("promo-first", "begin; " + promo_first + " select pg_sleep(8); commit;")
second = None
try:
    wait_for_activity("promo-first", "wait_event = 'PgSleep'")
    second = start_request("promo-second", promo_second)
    wait_for_activity("promo-second", "wait_event_type = 'Lock'")
    _, first_error = first.communicate(timeout=12)
    _, second_error = second.communicate(timeout=12)
    if first.returncode or second.returncode == 0 or "promo exhausted" not in second_error:
        raise RuntimeError(f"Expected one promo reservation and one exhausted error. {first_error} {second_error}")
finally:
    for process in (first, second):
        if process is not None and process.poll() is None:
            process.kill()
            process.communicate()
if sql("select count(*) from public.payments where promo_code='QA_RACE_LAST_SLOT';") != "1":
    raise RuntimeError("The last promo reservation must generate exactly one order")
print("Two concurrent promo requests: only one order took the last application.")

sql((ROOT / "scripts" / "check_session_finance.sql").read_text(encoding="utf-8"))
print("Session finance passed: settlement, historical credits, break-even, expense revisions and MFA.")


def check_ci_restore():
    """Restore the disposable test cluster's synthetic database, never a remote project."""
    if os.getenv("GITHUB_ACTIONS") != "true":
        return
    port = os.environ.get("PGPORT", "")
    if (os.getenv("PGUSER") != "postgres" or not port.isdecimal()
            or any(os.getenv(k) for k in ("PGHOSTADDR", "PGSERVICE", "PGSERVICEFILE"))):
        raise RuntimeError("Restore drill requires the local Actions PostgreSQL service")
    # The host and source name are also checked at process startup. Require the exact
    # fixture accounts from this run and refuse non-disposable environments.
    if sql(f"""
        select current_database() = 'lesichi_test' and current_user = 'postgres'
          and current_setting('server_version_num')::int / 10000 = 17
          and exists(select from auth.users where id='{FIRST}' and email='first@example.invalid')
          and exists(select from auth.users where id='{SECOND}' and email='second@example.invalid')
          and exists(select from public.payments where promo_code='QA_RACE_LAST_SLOT');
    """) != "t":
        raise RuntimeError("Missing local PostgreSQL 17 test fixtures")

    # Use the same image already pulled by the Actions service, not the runner's
    # potentially older pg_dump. Keep the archive in memory and out of logs/artifacts.
    client = [
        "docker", "run", "--rm", "--pull=never", "--network=host", "-i",
        "-e", "PGPASSWORD", "postgres:17",
    ]
    connection = ["-h", "127.0.0.1", "-p", port, "-U", "postgres"]

    def run(command, payload=None):
        result = subprocess.run(command, input=payload, capture_output=True, timeout=60)
        if result.returncode:
            raise RuntimeError(f"Local restore drill failed at {command[len(client)] if command[0] == 'docker' else 'verification'}")
        return result.stdout

    # Compare complete rows, including balances and statuses, independent of row order.
    checks = [
        f"select count(*), md5(string_agg(to_jsonb(r)::text, ',' order by to_jsonb(r)::text)) from {table} r;"
        for table in ("public.sessions", "public.bookings", "public.payments",
                      "public.user_packages", "public.profiles", "storage.objects")
    ]
    snapshot = "\n".join(checks).encode()
    expected = run(PSQL, snapshot)
    archive = run(client + ["pg_dump", *connection, "-Fc", "--no-publications",
                            "--no-subscriptions", "-d", "lesichi_test"])
    if not archive.startswith(b"PGDMP"):
        raise RuntimeError("Missing PostgreSQL custom archive")

    target = "lesichi_ci_restore_" + uuid.uuid4().hex
    sql(f"create database {target} template template0;")
    try:
        run(client + ["pg_restore", *connection, "--exit-on-error", "--single-transaction",
                      "--no-owner", "-d", target], archive)
        if run([*PSQL, "-d", target], snapshot) != expected:
            raise RuntimeError("Restored synthetic data differs from source")
    finally:
        sql(f"drop database {target} with (force);")
    print("CI restore passed: isolated PostgreSQL 17 archive restored, six table snapshots matched.")


check_ci_restore()
