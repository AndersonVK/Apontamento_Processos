-- Endurecimento de segurança (auditoria). Já aplicada no projeto.
-- 1) Funções internas não são chamáveis pela API (antes, qualquer visitante SEM LOGIN podia
--    chamar apply_membership / apply_*_schedule e reescrever o histórico de equipes/jornadas).
-- 2) Funções do app: só usuário logado.
-- 3) handle_new_user: o papel (role) nunca vem dos metadados do cadastro; todo novo usuário
--    entra como Operário (antes, quem se cadastrasse com {"role":"director"} virava diretor
--    se o cadastro público estivesse ligado).
-- 4) search_path fixo nas funções auxiliares.

REVOKE ALL ON FUNCTION apply_membership(uuid, uuid, date, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION apply_team_schedule(uuid, time, time, time, time, date, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION apply_employee_schedule(uuid, boolean, time, time, time, time, date, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION employees_sync_membership() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION employees_sync_schedule() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION teams_sync_schedule() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION stamp_record_team() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION handle_new_user() FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION set_employee_membership(uuid, uuid, boolean, date) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION set_employee_schedule(uuid, boolean, time, time, time, time, date) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION set_team_schedule(uuid, time, time, time, time, date) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION team_last_closed(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION team_roster(uuid, date) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION team_month_days(uuid, date, date) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION schedule_for(uuid, uuid, date) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION employee_team_on(uuid, date) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION day_locked(date) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION set_employee_membership(uuid, uuid, boolean, date) TO authenticated;
GRANT EXECUTE ON FUNCTION set_employee_schedule(uuid, boolean, time, time, time, time, date) TO authenticated;
GRANT EXECUTE ON FUNCTION set_team_schedule(uuid, time, time, time, time, date) TO authenticated;
GRANT EXECUTE ON FUNCTION team_last_closed(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION team_roster(uuid, date) TO authenticated;
GRANT EXECUTE ON FUNCTION team_month_days(uuid, date, date) TO authenticated;
GRANT EXECUTE ON FUNCTION schedule_for(uuid, uuid, date) TO authenticated;
GRANT EXECUTE ON FUNCTION employee_team_on(uuid, date) TO authenticated;
GRANT EXECUTE ON FUNCTION day_locked(date) TO authenticated;

CREATE OR REPLACE FUNCTION handle_new_user() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  INSERT INTO public.profiles(user_id, name, role)
  VALUES (
    NEW.id,
    COALESCE(
      NULLIF(NEW.raw_user_meta_data->>'name', ''),
      NULLIF(NEW.raw_user_meta_data->>'full_name', ''),
      split_part(NEW.email, '@', 1),
      'Usuário'
    ),
    'worker'
  )
  ON CONFLICT (user_id) DO NOTHING;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION handle_new_user() FROM PUBLIC, anon, authenticated;

ALTER FUNCTION my_role() SET search_path = public;
ALTER FUNCTION my_team_id() SET search_path = public;
ALTER FUNCTION my_profile() SET search_path = public;
ALTER FUNCTION update_updated_at() SET search_path = public;
