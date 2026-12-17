-- Trigger functions are not meant to be called directly.
alter function touch_updated_at() set search_path = public;
revoke execute on function guard_employee_fields() from authenticated, anon, public;
revoke execute on function touch_updated_at() from authenticated, anon, public;
