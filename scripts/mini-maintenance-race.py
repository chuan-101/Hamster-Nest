"""Only for an empty, network-isolated PostgreSQL clone. Uses its Unix socket."""
import os
import subprocess as sp
import time

if not os.environ.get('PGHOST', '').startswith('/'):
    raise SystemExit('isolated local socket required')
PSQL = ['psql', '-XAtq', '-v', 'ON_ERROR_STOP=1', '-v', 'VERBOSITY=verbose']


def query(sql):
    return sp.check_output(PSQL + ['-c', sql], text=True, timeout=8).strip()


if query("""select inet_server_addr() is null and current_setting('listen_addresses')=''
         and not exists(select from auth.users) and not exists(select from codex_control)
         and (select not enabled from private.mini_maintenance)""") != 't':
    raise SystemExit('empty offline clone required')

write = ("with u as (insert into auth.users(id) values(gen_random_uuid()) returning id) "
         "insert into public.codex_control(user_id,action) select id,'wake' from u;")
pause = 'update private.mini_maintenance set enabled=true where singleton;'


def race(first, second, finish, reject):
    env = dict(os.environ, PGAPPNAME='mini_guard_race_' + str(os.getpid()))
    with sp.Popen(PSQL, stdin=sp.PIPE, stdout=sp.PIPE, text=True) as holder:
        holder.stdin.write("begin; set local idle_in_transaction_session_timeout='10s';" + first + "select 1;\n")
        holder.stdin.flush()
        assert holder.stdout.readline().strip() == '1'
        with sp.Popen(PSQL + ['-c', second], stderr=sp.PIPE, text=True, env=env) as waiting:
            try:
                for _ in range(60):
                    if query("select count(*) from pg_stat_activity where wait_event_type='Lock' "
                             "and application_name='" + env['PGAPPNAME'] + "'") == '1':
                        break
                    time.sleep(0.02)
                else:
                    raise RuntimeError('no observable lock wait')
            finally:
                holder.stdin.write(finish + ';\n')
                holder.stdin.close()
            error = waiting.communicate(timeout=10)[1]
            if reject:
                assert waiting.returncode and 'HN001' in error, error
            else:
                assert waiting.returncode == 0, error
        assert holder.wait(timeout=8) == 0


race(write, 'begin;' + pause + 'rollback;', 'rollback', False)
try:
    race(pause, 'begin;' + write + 'rollback;', 'commit', True)
finally:
    query('update private.mini_maintenance set enabled=false where singleton;')
assert query('select count(*) from public.codex_control') == '0'
print('admitted write drains first, late write refused, no commands committed')
