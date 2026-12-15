-- Pacote para a cópia local do aparelho (uma chamada só): cadastros + movimento recente.
--  * cadastros: equipes, funcionários (SEM CPF), histórico de equipe, projetos, atividades/campos/opções, perfis (só nome/função/equipe);
--  * movimento: lançamentos dos últimos 30 dias COM lançamento (+ valores dos campos), faltas, paradas, empréstimos e dias da equipe nesse período.
--  * escopo: líder = a equipe dele (equipe do funcionário ou do líder no lançamento); gerente/diretor = tudo.
-- Preços NÃO entram. SECURITY INVOKER: as políticas de acesso (RLS) continuam valendo.
CREATE OR REPLACE FUNCTION offline_snapshot() RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path = public AS $$
DECLARE
  v_role text := my_role();
  v_team uuid;
  v_all boolean;
  v_from date;
  v_result jsonb;
BEGIN
  SELECT team_id INTO v_team FROM profiles WHERE user_id = auth.uid() LIMIT 1;
  v_all := v_role IN ('director', 'manager') OR v_team IS NULL;

  SELECT min(work_date) INTO v_from FROM (
    SELECT DISTINCT a.work_date FROM apontamentos a
     WHERE v_all OR a.team_id = v_team OR a.leader_team_id = v_team
     ORDER BY a.work_date DESC LIMIT 30
  ) d;
  v_from := COALESCE(v_from, current_date - 30);

  SELECT jsonb_build_object(
    'generated_at', now(),
    'window_from', v_from,
    'teams', COALESCE((SELECT jsonb_agg(to_jsonb(t)) FROM teams t), '[]'::jsonb),
    'employees', COALESCE((SELECT jsonb_agg(to_jsonb(e) - 'cpf') FROM employees e), '[]'::jsonb),
    'employee_team_history', COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'id', h.id, 'employee_id', h.employee_id, 'team_id', h.team_id, 'during', h.during::text)) FROM employee_team_history h), '[]'::jsonb),
    'projects', COALESCE((SELECT jsonb_agg(to_jsonb(p)) FROM projects p), '[]'::jsonb),
    'activities', COALESCE((SELECT jsonb_agg(to_jsonb(ac)) FROM activities ac), '[]'::jsonb),
    'activity_fields', COALESCE((SELECT jsonb_agg(to_jsonb(f)) FROM activity_fields f), '[]'::jsonb),
    'activity_field_options', COALESCE((SELECT jsonb_agg(to_jsonb(o)) FROM activity_field_options o), '[]'::jsonb),
    'profiles', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', pr.id, 'name', pr.name, 'role', pr.role, 'team_id', pr.team_id)) FROM profiles pr), '[]'::jsonb),
    'apontamentos', COALESCE((SELECT jsonb_agg(to_jsonb(a)) FROM apontamentos a
        WHERE a.work_date >= v_from AND (v_all OR a.team_id = v_team OR a.leader_team_id = v_team)), '[]'::jsonb),
    'apontamento_field_values', COALESCE((SELECT jsonb_agg(to_jsonb(fv)) FROM apontamento_field_values fv
        JOIN apontamentos a ON a.id = fv.apontamento_id
        WHERE a.work_date >= v_from AND (v_all OR a.team_id = v_team OR a.leader_team_id = v_team)), '[]'::jsonb),
    'absences', COALESCE((SELECT jsonb_agg(to_jsonb(b)) FROM absences b WHERE b.work_date >= v_from), '[]'::jsonb),
    'idle_blocks', COALESCE((SELECT jsonb_agg(to_jsonb(i)) FROM idle_blocks i WHERE i.work_date >= v_from), '[]'::jsonb),
    'employee_loans', COALESCE((SELECT jsonb_agg(to_jsonb(l)) FROM employee_loans l WHERE l.work_date >= v_from), '[]'::jsonb),
    'team_days', COALESCE((SELECT jsonb_agg(to_jsonb(d)) FROM team_days d WHERE d.work_date >= v_from), '[]'::jsonb)
  ) INTO v_result;

  RETURN v_result;
END $$;
GRANT EXECUTE ON FUNCTION offline_snapshot() TO authenticated;
