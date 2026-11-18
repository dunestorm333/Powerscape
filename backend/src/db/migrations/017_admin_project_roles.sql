-- Global and Workspace Admins are project admins on every project they are a member of: raises
-- any lower membership role they already hold.
UPDATE project_members m SET role = 'admin'
FROM users u
WHERE u.id = m.user_id AND u.system_role <> 'member' AND m.role <> 'admin';
