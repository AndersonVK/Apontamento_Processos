-- Chamada do dia: cada apontamento informa se está sem quantidade (a tela mostra "em andamento"/"falta quantidade").
CREATE OR REPLACE FUNCTION apontamento_sem_quantidade(p_id uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM apontamentos a
     WHERE a.id = p_id AND NOT a.no_quantity
       AND EXISTS (SELECT 1 FROM activity_fields f WHERE f.activity_id = a.activity_id AND f.name = 'Quantidade')
       AND NOT EXISTS (SELECT 1 FROM apontamento_field_values v
                         JOIN activity_fields f ON f.id = v.field_id AND f.name = 'Quantidade'
                        WHERE v.apontamento_id = a.id AND btrim(v.value) <> ''));
$$;
GRANT EXECUTE ON FUNCTION apontamento_sem_quantidade(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION apontamento_incompleto(p_id uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM apontamentos a WHERE a.id = p_id AND a.end_time IS NULL)
      OR apontamento_sem_quantidade(p_id);
$$;

DO $mig$
DECLARE d text; d2 text;
BEGIN
  d := pg_get_functiondef('team_roster(uuid,date)'::regprocedure);
  d2 := replace(d, '''activity'', jsonb_build_object(''id'', ac.id, ''name'', ac.name),',
                   '''missing_qty'', apontamento_sem_quantidade(a.id), ''activity'', jsonb_build_object(''id'', ac.id, ''name'', ac.name),');
  IF d2 = d THEN RAISE EXCEPTION 'team_roster: trecho não encontrado'; END IF;
  EXECUTE d2;
END $mig$;
