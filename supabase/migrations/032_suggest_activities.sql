-- Sugestão de atividades para o lançamento (até 5):
--  1–3: o que ESTE funcionário mais fez NESTE projeto (últimos 30 dias COM lançamento no projeto, peso cai à metade a cada 3 dias com lançamento);
--       só entram atividades que alguém da equipe lançou no projeto nos últimos 5 dias com lançamento ("tarefa morta" sai);
--  4–5: o que a EQUIPE mais fez neste projeto (últimos 14 dias com lançamento, também sem as "mortas"), as lançadas no próprio dia primeiro;
--  vagas que sobrarem: o que o funcionário mais faz em outros projetos.
-- "Dia" aqui é dia com lançamento (não dia corrido): pausas e feriados não envelhecem a lista.
-- O próprio dia (p_date) conta; dias depois dele não.
CREATE OR REPLACE FUNCTION suggest_activities(p_employee uuid, p_project uuid, p_date date)
RETURNS uuid[]
LANGUAGE sql STABLE SET search_path = public AS $$
WITH tm AS (SELECT employee_team_on(p_employee, p_date) AS id),
pdays AS (
  SELECT work_date, row_number() OVER (ORDER BY work_date DESC) AS rn
  FROM (SELECT DISTINCT work_date FROM apontamentos
         WHERE project_id = p_project AND work_date <= p_date
         ORDER BY work_date DESC LIMIT 30) d
),
alive AS (
  SELECT DISTINCT a.activity_id
  FROM apontamentos a JOIN pdays d ON d.work_date = a.work_date AND d.rn <= 5, tm
  WHERE a.project_id = p_project AND (tm.id IS NULL OR a.team_id = tm.id)
),
emp AS (
  SELECT a.activity_id,
         sum(power(0.5, (d.rn - 1) / 3.0)) AS score,
         max(a.work_date) AS last_d
  FROM apontamentos a JOIN pdays d ON d.work_date = a.work_date
  WHERE a.employee_id = p_employee AND a.project_id = p_project
  GROUP BY a.activity_id
),
team AS (
  SELECT a.activity_id,
         bool_or(a.work_date = p_date) AS today,
         sum(power(0.5, (d.rn - 1) / 3.0)) AS score
  FROM apontamentos a JOIN pdays d ON d.work_date = a.work_date AND d.rn <= 14, tm
  WHERE a.project_id = p_project AND (tm.id IS NULL OR a.team_id = tm.id)
    AND a.activity_id IN (SELECT activity_id FROM alive)
  GROUP BY a.activity_id
),
edays AS (
  SELECT work_date, row_number() OVER (ORDER BY work_date DESC) AS rn
  FROM (SELECT DISTINCT work_date FROM apontamentos
         WHERE employee_id = p_employee AND work_date <= p_date
         ORDER BY work_date DESC LIMIT 30) x
),
glob AS (
  SELECT a.activity_id, sum(power(0.5, (e.rn - 1) / 3.0)) AS score
  FROM apontamentos a JOIN edays e ON e.work_date = a.work_date
  WHERE a.employee_id = p_employee AND a.project_id IS DISTINCT FROM p_project  -- só OUTROS projetos
  GROUP BY a.activity_id
),
cand AS (
  (SELECT activity_id, 1 AS prio, -score AS k1, -extract(epoch FROM last_d)::float8 AS k2
     FROM emp WHERE activity_id IN (SELECT activity_id FROM alive)
    ORDER BY score DESC, last_d DESC LIMIT 3)
  UNION ALL
  SELECT activity_id, 2, (NOT today)::int::float8, -score FROM team
  UNION ALL
  SELECT activity_id, 3, -score, 0::float8 FROM glob
),
best AS (
  SELECT DISTINCT ON (c.activity_id) c.activity_id, c.prio, c.k1, c.k2
  FROM cand c JOIN activities ac ON ac.id = c.activity_id AND ac.active IS NOT FALSE
  ORDER BY c.activity_id, c.prio, c.k1, c.k2
)
SELECT COALESCE(array_agg(activity_id ORDER BY prio, k1, k2), ARRAY[]::uuid[])
FROM (SELECT * FROM best ORDER BY prio, k1, k2 LIMIT 5) y
WHERE p_project IS NOT NULL;
$$;
GRANT EXECUTE ON FUNCTION suggest_activities(uuid, uuid, date) TO authenticated;
