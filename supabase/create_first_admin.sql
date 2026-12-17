-- Create the first Admin login (run once in the Supabase SQL Editor).
-- Replace the three values below. After that, add everyone else from the app.
do $$
declare
  emp_id text := 'YOUR-EMPLOYEE-ID';
  name text := 'Your Full Name';
  pin text := 'a-temporary-password';   -- you'll be asked to change it at first sign-in
  uid uuid := gen_random_uuid();
  mail text := lower(emp_id) || '@opsnexus.local';
begin
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at, confirmation_token, email_change, email_change_token_new, recovery_token)
  values ('00000000-0000-0000-0000-000000000000', uid, 'authenticated', 'authenticated', mail, extensions.crypt(pin, extensions.gen_salt('bf')), now(),
    '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', '');
  insert into auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
  values (gen_random_uuid(), uid, uid::text, json_build_object('sub', uid::text, 'email', mail)::jsonb, 'email', now(), now(), now());
  insert into public.employees (user_id, employee_id, full_name, role) values (uid, emp_id, name, 'admin');
end $$;
