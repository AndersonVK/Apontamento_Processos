-- A chamada de uma equipe deixa de incluir TODOS os lançamentos feitos pelo usuário logado no dia
-- (`a.leader_id = v_me`): para gerente/diretor isso trazia funcionários de outras equipes como "emprestados".
-- Passa a valer só: era da equipe no dia (team_id), lançado por líder desta equipe (leader_team_id) ou emprestado (employee_loans).
CREATE OR REPLACE FUNCTION team_roster(p_team uuid, p_date date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = public AS $$
DECLARE v_me uuid; v_ids uuid[]; v_result jsonb;
BEGIN
  SELECT id INTO v_me FROM profiles WHERE user_id = auth.uid() LIMIT 1;

  SELECT array_agg(DISTINCT s.id) INTO v_ids FROM (
    SELECT h.employee_id AS id FROM employee_team_history h
     WHERE h.team_id = p_team AND h.during @> p_date
    UNION
    SELECT a.employee_id FROM apontamentos a
     WHERE a.work_date = p_date AND (a.team_id = p_team OR a.leader_team_id = p_team)
    UNION
    SELECT l.employee_id FROM employee_loans l
     WHERE l.work_date = p_date AND l.to_team_id = p_team
  ) s;
  v_ids := COALESCE(v_ids, ARRAY[]::uuid[]);

  SELECT jsonb_build_object(
    'team', (SELECT to_jsonb(t) FROM teams t WHERE t.id = p_team),
    'team_day', (SELECT to_jsonb(d) FROM team_days d WHERE d.team_id = p_team AND d.work_date = p_date),
    'employees', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', e.id, 'name', e.name, 'registration', e.registration, 'active', e.active,
        'is_member', (et.team_id = p_team),
        'team_id', et.team_id, 'team_name', tm.name,
        'schedule', (SELECT to_jsonb(sc) FROM schedule_for(e.id, COALESCE(et.team_id, p_team), p_date) sc)
      ) ORDER BY e.name)
      FROM employees e
      CROSS JOIN LATERAL (SELECT employee_team_on(e.id, p_date) AS team_id) et
      LEFT JOIN teams tm ON tm.id = et.team_id
      WHERE e.id = ANY (v_ids) AND NOT e.no_tracking
    ), '[]'::jsonb),
    'apontamentos', COALESCE((
      SELECT jsonb_agg(to_jsonb(a) || jsonb_build_object(
        'activity', jsonb_build_object('id', ac.id, 'name', ac.name),
        'project', jsonb_build_object('id', pr.id, 'name', pr.name),
        'leader', jsonb_build_object('id', lp.id, 'name', lp.name),
        'field_values', COALESCE((
          SELECT jsonb_agg(jsonb_build_object('value', fv.value,
                 'field', jsonb_build_object('name', f.name, 'unit', f.unit, 'field_type', f.field_type)))
          FROM apontamento_field_values fv JOIN activity_fields f ON f.id = fv.field_id
          WHERE fv.apontamento_id = a.id), '[]'::jsonb)
      ) ORDER BY a.start_time)
      FROM apontamentos a
      LEFT JOIN activities ac ON ac.id = a.activity_id
      LEFT JOIN projects pr ON pr.id = a.project_id
      LEFT JOIN profiles lp ON lp.id = a.leader_id
      WHERE a.work_date = p_date AND (a.team_id = p_team OR a.leader_team_id = p_team)
    ), '[]'::jsonb),
    'absences', COALESCE((SELECT jsonb_agg(to_jsonb(b)) FROM absences b
                           WHERE b.work_date = p_date AND b.employee_id = ANY (v_ids)), '[]'::jsonb),
    'idle', COALESCE((SELECT jsonb_agg(to_jsonb(i)) FROM idle_blocks i
                       WHERE i.work_date = p_date AND i.employee_id = ANY (v_ids)), '[]'::jsonb),
    'loans', COALESCE((SELECT jsonb_agg(to_jsonb(l)) FROM employee_loans l
                        WHERE l.work_date = p_date AND (l.to_team_id = p_team OR l.from_team_id = p_team)), '[]'::jsonb),
    'teams', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name) ORDER BY t.name) FROM teams t), '[]'::jsonb)
  ) INTO v_result;

  RETURN v_result;
END $$;
GRANT EXECUTE ON FUNCTION team_roster(uuid, date) TO authenticated;
