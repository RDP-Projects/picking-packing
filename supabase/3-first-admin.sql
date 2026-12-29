-- First: Authentication > Users > Add user > Create new user. Enter your email and a password, tick "Auto Confirm User".
-- Then change the two values below (your name and the same email) and run this once.
insert into public.staff (id, name, email, role)
select id, 'Your name', email, 'admin' from auth.users where email = lower('you@example.com')
returning name, email, role;   -- it should show one row; no row means the email doesn't match
