-- Apontamento "em andamento": pode ser salvo sem horário final e sem quantidade; conclui-se depois.
--  * end_time passa a aceitar NULL (NULL = em andamento)
--  * "incompleto" = sem horário final OU (atividade tem Quantidade, não é "sem quantidade" e nada foi informado)
--  * o dia da equipe não fecha com apontamentos incompletos
--  * preços ignoram apontamentos em andamento (sem horário final não há horas)

ALTER TABLE apontamentos ALTER COLUMN end_time DROP NOT NULL;
ALTER TABLE apontamentos DROP CONSTRAINT IF EXISTS apontamentos_end_after_start;
ALTER TABLE apontamentos ADD CONSTRAINT apontamentos_end_after_start CHECK (end_time IS NULL OR end_time > start_time);

CREATE OR REPLACE FUNCTION apontamento_incompleto(p_id uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM apontamentos a
     WHERE a.id = p_id
       AND (a.end_time IS NULL
            OR (NOT a.no_quantity
                AND EXISTS (SELECT 1 FROM activity_fields f WHERE f.activity_id = a.activity_id AND f.name = 'Quantidade')
                AND NOT EXISTS (SELECT 1 FROM apontamento_field_values v
                                  JOIN activity_fields f ON f.id = v.field_id AND f.name = 'Quantidade'
                                 WHERE v.apontamento_id = a.id AND btrim(v.value) <> ''))));
$$;
GRANT EXECUTE ON FUNCTION apontamento_incompleto(uuid) TO authenticated;

-- Não fecha o dia com apontamento em andamento / sem quantidade
CREATE OR REPLACE FUNCTION team_days_block_close() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE n int;
BEGIN
  IF NEW.closed_at IS NOT NULL AND (TG_OP = 'INSERT' OR OLD.closed_at IS NULL) THEN
    SELECT count(*) INTO n FROM apontamentos a
     WHERE a.work_date = NEW.work_date AND (a.team_id = NEW.team_id OR a.leader_team_id = NEW.team_id)
       AND apontamento_incompleto(a.id);
    IF n > 0 THEN
      RAISE EXCEPTION 'Há % apontamento(s) em andamento ou sem quantidade. Conclua antes de fechar o dia.', n USING ERRCODE = 'P0001';
    END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_team_days_block_close ON team_days;
CREATE TRIGGER trg_team_days_block_close BEFORE INSERT OR UPDATE ON team_days
  FOR EACH ROW EXECUTE FUNCTION team_days_block_close();

-- Salvar: horário final opcional (em andamento conta como ocupado até o fim do dia nos conflitos)
CREATE OR REPLACE FUNCTION save_apontamento(p_row jsonb, p_fields jsonb DEFAULT '[]'::jsonb, p_force boolean DEFAULT false)
RETURNS jsonb
LANGUAGE plpgsql
AS $$
DECLARE
  v_emp uuid := (p_row->>'employee_id')::uuid;
  v_date date := (p_row->>'work_date')::date;
  v_start time := (p_row->>'start_time')::time;
  v_end time := NULLIF(p_row->>'end_time', '')::time;
  v_clash record;
  v_abs boolean;
  v_id uuid;
BEGIN
  IF NOT p_force THEN
    SELECT s, e INTO v_clash FROM (
      SELECT start_time s, COALESCE(end_time, time '23:59') e FROM apontamentos WHERE employee_id = v_emp AND work_date = v_date
      UNION ALL
      SELECT start_time, end_time FROM idle_blocks WHERE employee_id = v_emp AND work_date = v_date
    ) x
    WHERE x.s < COALESCE(v_end, time '23:59') AND x.e > v_start
    LIMIT 1;
    SELECT EXISTS (SELECT 1 FROM absences WHERE employee_id = v_emp AND work_date = v_date) INTO v_abs;
    IF v_clash.s IS NOT NULL OR v_abs THEN
      RETURN jsonb_build_object(
        'status', 'conflict',
        'overlap_start', v_clash.s, 'overlap_end', v_clash.e,
        'absence', v_abs);
    END IF;
  END IF;

  INSERT INTO apontamentos(employee_id, activity_id, project_id, leader_id, work_date, start_time, end_time, notes, no_quantity)
  VALUES (v_emp, (p_row->>'activity_id')::uuid, (p_row->>'project_id')::uuid, (p_row->>'leader_id')::uuid,
          v_date, v_start, v_end, NULLIF(p_row->>'notes', ''), COALESCE((p_row->>'no_quantity')::boolean, false))
  RETURNING id INTO v_id;

  INSERT INTO apontamento_field_values(apontamento_id, field_id, value)
  SELECT v_id, (f->>'field_id')::uuid, f->>'value' FROM jsonb_array_elements(p_fields) f;

  RETURN jsonb_build_object('status', 'ok', 'id', v_id);
END $$;

-- Preços: só apontamentos com horário final (reescreve as funções existentes com um filtro a mais)
DO $mig$
DECLARE d text; d2 text;
BEGIN
  d := pg_get_functiondef('pricing_records(date,date)'::regprocedure);
  d2 := replace(d, 'WHERE a.work_date BETWEEN p_from AND p_to', 'WHERE a.end_time IS NOT NULL AND a.work_date BETWEEN p_from AND p_to');
  IF d2 = d THEN RAISE EXCEPTION 'pricing_records: trecho não encontrado'; END IF;
  EXECUTE d2;

  d := pg_get_functiondef('pricing_day(date)'::regprocedure);
  d2 := replace(d, 'WHERE a.work_date BETWEEN p_date - 7 AND p_date', 'WHERE a.end_time IS NOT NULL AND a.work_date BETWEEN p_date - 7 AND p_date');
  IF d2 = d THEN RAISE EXCEPTION 'pricing_day: trecho não encontrado'; END IF;
  EXECUTE d2;
END $mig$;
