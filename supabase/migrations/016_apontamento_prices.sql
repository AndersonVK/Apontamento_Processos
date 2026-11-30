-- Valor unitário por apontamento. Preenchido pelo gerente/diretor (tela de precificação virá depois);
-- fica em tabela própria para o líder não ver nem alterar. Os relatórios juntam pelo apontamento.
CREATE TABLE IF NOT EXISTS apontamento_prices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  apontamento_id uuid NOT NULL UNIQUE REFERENCES apontamentos(id) ON DELETE CASCADE,
  unit_value numeric(12,4) NOT NULL CHECK (unit_value >= 0),
  updated_by uuid REFERENCES profiles(id),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE apontamento_prices ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON apontamento_prices TO authenticated;
CREATE POLICY prices_manage ON apontamento_prices FOR ALL
  USING (my_role() IN ('director', 'manager'))
  WITH CHECK (my_role() IN ('director', 'manager'));

CREATE OR REPLACE FUNCTION prices_stamp() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  NEW.updated_at := now();
  NEW.updated_by := COALESCE((SELECT id FROM profiles WHERE user_id = auth.uid() LIMIT 1), NEW.updated_by);
  RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION prices_stamp() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_prices_stamp BEFORE INSERT OR UPDATE ON apontamento_prices
  FOR EACH ROW EXECUTE FUNCTION prices_stamp();
CREATE TRIGGER trg_audit_apontamento_prices AFTER INSERT OR UPDATE OR DELETE ON apontamento_prices
  FOR EACH ROW EXECUTE FUNCTION audit_row();

-- Relatório: ganha a coluna do valor unitário (nula para quem não pode ver preços)
CREATE OR REPLACE VIEW report_apontamentos WITH (security_invoker = true) AS
SELECT a.id, a.work_date, a.start_time, a.end_time,
       (EXTRACT(EPOCH FROM (a.end_time - a.start_time)) / 60)::int AS minutes,
       a.employee_id, e.name AS employee_name, e.registration AS employee_registration,
       a.team_id, t.name AS team_name,
       a.leader_id, lp.name AS leader_name, a.leader_team_id, lt.name AS leader_team_name,
       a.project_id, pr.name AS project_name, a.activity_id, ac.name AS activity_name,
       a.notes, a.created_at,
       ap.unit_value
FROM apontamentos a
JOIN employees e ON e.id = a.employee_id
LEFT JOIN teams t ON t.id = a.team_id
LEFT JOIN profiles lp ON lp.id = a.leader_id
LEFT JOIN teams lt ON lt.id = a.leader_team_id
LEFT JOIN projects pr ON pr.id = a.project_id
LEFT JOIN activities ac ON ac.id = a.activity_id
LEFT JOIN apontamento_prices ap ON ap.apontamento_id = a.id;
