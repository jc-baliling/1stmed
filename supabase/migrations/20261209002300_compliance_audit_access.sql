begin;

drop policy if exists audit_logs_select_manager on public.audit_logs;
create policy audit_logs_select_manager on public.audit_logs for select to authenticated
using ((select public.jwt_role()) = 'manager' and branch_id = (select public.jwt_branch()));

commit;
