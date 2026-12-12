# Para o futuro (anotado, ainda não feito)

## Página de inconsistências (para o líder/gerente conferir)
Uma tela que lista o que merece uma segunda olhada, em vez de o sistema recusar o lançamento:
- **Valores fora do padrão**: por exemplo, quem costuma colher 50 caixas e aparece com 500 num apontamento (comparar com a média da pessoa/atividade).
- **Horários sobrepostos** entre líderes diferentes no mesmo funcionário (hoje só aparece o aviso na chamada).
- **Falta junto com horas lançadas** no mesmo funcionário e dia.
- **Falta marcada por dois líderes** (o último a gravar sobrescreve o motivo; o histórico fica no registro de alterações).
- Dia fechado que foi alterado depois (gerente/diretor), usando o registro de alterações.

## Registro de alterações (`audit_log`)
O banco já grava quem, quando, o valor antigo e o novo de apontamentos, faltas, horários parados, dias da equipe,
empréstimos, funcionários, equipes, projetos, atividades e perfis. Falta criar as telas para consultar.

## Relatórios
Por dia, por funcionário e por equipe/líder, com exportação para Excel e PDF. O banco já tem as views
`report_apontamentos`, `report_field_values` e `report_absences`. Decidir: horas "por equipe" usam a equipe do líder
(onde o trabalho foi feito) ou a equipe de origem do funcionário (as duas já ficam gravadas).

## Horas trabalhadas e almoço (decidido: tratar nos relatórios)
Os lançamentos ficam como o líder digitou (ex.: 07:00–17:00, que atravessa o almoço). Nos relatórios, as horas trabalhadas
descontam o trecho do registro que cai dentro do almoço da jornada que valia naquele dia (versões de jornada por data já existem:
funcionário > exceção do dia > equipe > padrão 07–17 / 12–13).
- O desconto deve ficar numa única consulta-base (por exemplo, uma coluna de minutos líquidos em `report_apontamentos`),
  para todos os relatórios mostrarem o mesmo número. Quando houver mais de um registro no mesmo dia, descontar sobre a união dos horários.
- Se for preciso registrar quem trabalhou durante o almoço, criar uma marca "trabalhou no almoço" no lançamento
  e o cálculo respeita a marca.
- Hoje o cartão do registro mostra a duração bruta (10h) e a chamada mostra a jornada coberta sem o almoço (9h).
  Se incomodar, o cartão passa a descontar o almoço só na exibição.
- Alternativa descartada por ora: dividir o lançamento em dois (manhã e tarde) ao salvar, com as quantidades divididas pelo tempo.

## Precificação (feita: aba Preços)
Aba **Preços** (gerente/diretor): por dia, um cartão por grupo (atividade + projeto) com ganho por hora (mín/média/máx), ganho por
mês (× 8 h × 22 dias), produção em relação à média dos dias anteriores, referência, último preço e custo do dia. O gerente digita
o preço ou usa os botões (−10%, −5%, +5%, +10%, igual ao último, referência) e confirma (um grupo ou todos). Exceção por pessoa
(toque no nome). Referências por atividade e, opcionalmente, por projeto em "Referências". Faixa avisa dias anteriores com preço pendente.
Banco: `activity_reference_prices`, `daily_prices`, `apontamento_prices.is_exception`; funções `pricing_day`, `set_daily_price`,
`confirm_daily_prices`, `set_person_price`, `pricing_pending_days`. Apontamento novo numa data já precificada recebe o preço do dia.
Ideias para depois: mini gráfico de preço/produção dos últimos dias, alerta de produção fora do padrão por pessoa,
travar o preço quando o dia for fechado para pagamento, valores por período/em lote, e o total quantidade × preço nos relatórios.

## Outros itens em aberto
- Turno que cruza a meia-noite (ver sugestões combinadas).
- CPF: tirar das listas, restringir a diretor/gerente e limpar dados locais ao sair.
- Ambiente de teste separado do de produção.
- iPhone (Safari): limites de armazenamento e uso offline; APK para Android.
- Módulo Processos.

## Virada de meia-noite (feito: divisão no app)
Lançamento com término antes do início (ex.: 22:00–06:00) vira dois registros: 22:00–24:00 no dia e 00:00–06:00 no dia seguinte,
com as quantidades numéricas divididas pelo tempo de cada dia. Jornada de equipe/funcionário noturna também é aceita.
Ponto de atenção: se o dia seguinte já estiver fechado ou o servidor recusar a segunda parte, ela aparece no aviso vermelho
de "recusado" (a primeira parte já foi salva).

## Importação da planilha de novembro/2026 (feita)
180 linhas (03/11–12/11) importadas: 164 apontamentos (com valor unitário em `apontamento_prices`), 89 quantidades,
15 faltas (9 sem justificativa, 6 atestado) e 1 horário justificado (Erison, 06/11, "saiu mais cedo").
- Cada apontamento importado tem `local_id` = `import-nov26-<linha da planilha>`; o líder gravado é o diretor.
- Para desfazer só o importado (apaga também quantidades e valores, que são ligados ao apontamento):
  `DELETE FROM apontamentos WHERE local_id LIKE 'import-nov26-%';` — faltas e o horário justificado têm `created_by` do diretor
  e foram criados na mesma data da importação.
- A tabela `import_stage_nov26` guarda os dados tratados (já com as correções de horário) e pode ser removida.
- Atividades criadas: Aplicação de defensivo (trator), Arrancando rama de batata, Bomba costal, Centralizar mangueira,
  Classificação de goiaba, Cortando arco, Desbrotar, Enrolar fitilho, Enrolar fitilho na planta, No chileno,
  Plantando rama de batata, Roçadeira costal. As atividades por hora não têm campo de quantidade (as horas vêm da duração).
- A conferir na planilha: linha 12 (Izia Cardoso, 04/11, Colheita de goiaba) tem 480 caixas com valor 0,16, enquanto os demais
  têm ~20 caixas com valor 4 — provavelmente 480 unidades e não caixas.

## Importação do WhatsApp (13/11 a 27/11/2026) (feita)
145 apontamentos, 103 quantidades, 9 faltas (5 sem justificativa, 4 atestado) e 5 horários justificados, equipe RD, sem valor unitário
(os dias aparecem como preço pendente na aba Preços).
- Marca de origem: `local_id` = `import-wa-nov26-<linha da planilha revisada>`. Para desfazer só esse lote:
  `DELETE FROM apontamentos WHERE local_id LIKE 'import-wa-nov26-%';` (quantidades saem junto). Faltas/horários justificados do lote
  têm `created_by` do diretor e foram criados na data da importação.
- Atividades criadas: Adubação, Arrancando batata no trator, Capina de mão (metros), Limpeza da sede, Outros serviços,
  Tirando rama de batata (caixas). Poda ganhou o campo Quantidade (pés).
- Correções aplicadas: Luciano 17/11 plantar rama = 720 m (12 linhas × 60); Marcelo 23/11 capina de mão em RD BET 01;
  Raimundo 26/11 irrigação em RD BET 02; buracos de até 10 min fechados (27).
- Pendências: apontamentos de 20/11 e 30/11 (feriado, sem trabalho); funcionários que foram emprestados a outra equipe e os
  demitidos (mudar equipe/inativar a partir da data, senão aparecem como "sem apontamento" na chamada da RD);
  data de início do Fábio (cadastro 26/11, primeiro lançamento 27/11). A tabela `import_stage_wa` guarda os dados tratados e pode ser removida.

## Importação do caderno da Estufa (03/11 a 27/11/2026) (feita)
89 fotos lidas por duas leituras independentes e conferidas à mão. Importados: 248 apontamentos (projeto E GRA 09, equipe Hidroponia ou RD emprestado),
243 quantidades, 246 qualidades (A/B), 7 faltas, 1 horário justificado (exame admissional, Francisco Gilmar, 06/11) e 36 empréstimos de RD para a Hidroponia
(Cristiano, Gilvan, Lucas e Marcos, 13 a 27/11, no horário trabalhado na estufa).
- Marca de origem: `local_id` = `import-estufa-nov26-<foto>-<n>`. Para desfazer só esse lote:
  `DELETE FROM apontamentos WHERE local_id LIKE 'import-estufa-nov26-%';` (quantidades e qualidades saem junto). Faltas, horário justificado e empréstimos
  do lote têm `created_by` do diretor e foram criados na data da importação.
- Atividades criadas: Desbrota + condução, Fitilho de condução / No chileno (atividade própria porque o preço é diferente), Pulverização, Capina dos becos, Limpeza,
  Descarte do lixo e Corte do filho (as duas últimas por hora). Novo campo "Qualidade" (lista A, B, C, não obrigatório) nas atividades da estufa.
- Ajustes combinados: Marcos 11/11 (início 14:55), Gilvan 12/11 (151), Cristiano 05/11 (Enrolar fitilho 07:00–08:30 e Roçadeira costal 08:30–16:45); buracos de até 10 min fechados.
- 27/11: a "Desbrota + condução" de João Francisco e Paulo Roberto termina às 15:00 (confirmado) e a "Limpeza da estufa" (15:00–16:45, 825 m, qualidade A) foi importada depois.
- Preços: 38 lançamentos receberam o preço do dia que já existia para o mesmo grupo; os demais aparecem como pendentes na aba Preços.
- As tabelas `import_stage_nov26`, `import_stage_wa` e `import_stage_estufa` guardam os dados tratados e podem ser removidas.


## Base de pagamento (quantidade x hora)
- Lançamento com atividade que tem "Quantidade" pode ser marcado "Sem quantidade: pagar por hora" (`apontamentos.no_quantity`).
- O preço do dia é por (data + atividade + projeto + base). Preço de referência só vale para a base normal da atividade.
- Falta (próximo passo combinado): lista de pendências de quantidade para o gerente completar depois, e coluna "base de pagamento" nos relatórios (view `report_apontamentos`).

## Simulador de preço
- Tela `Preços > Simulador` (menu sanduíche em Preços: Preços do dia, Referências, Simulador). Critério: o preço que leva o mais lento a R$ 2.100/mês e o mais rápido a R$ 3.500/mês (22 dias x 8 h), pela produção por hora na tarefa. Metas e filtros editáveis na tela.
- Distorções sempre visíveis: poucas pessoas/dias, faixa invertida, produção 40% fora da mediana, lançamentos curtos, exceções de preço, outra base de pagamento, vários projetos, qualidade fora da conta.
- Próximas telas de preço entram no mesmo menu.

## Simulador de preço (versão desktop, tela >= 1100 px)
- 3 faixas: esquerda (mês, projeto, metas, lista de tarefas do mês, distorções), centro (lançamentos reais editáveis: início, fim, quantidade e preço; salvam ao sair da célula), direita (faixa de preço, preço para testar, ganho por pessoa, "Aplicar a todas as linhas do mês" e "Usar como referência").
- Painel deslizante "Total real do mês por funcionário" abre sozinho a cada alteração real, com a variação (▲▼) desde a última leitura.
- Funções: `pricing_records`, `pricing_tasks`, `pricing_month_totals`, `set_record_price`, `apply_price_range` (migration 023).
- Não edita: quantidade de lançamentos "por hora" (para trocar a base use a edição normal do lançamento).

## Simulador: alterar tudo que está visível (anotado para depois)
- Hoje "Aplicar a todas as linhas do mês" pula lançamentos com preço próprio (exceção) quando nenhuma equipe está escolhida, e só atua na base de pagamento selecionada (quantidade ou hora).
- Quero poder alterar **tudo que está visível** na tela do meio: incluir as exceções e, se for o caso, as duas bases. Ideias: opção "incluir lançamentos com preço próprio" no botão, aplicar exatamente às linhas filtradas/visíveis, e normalizar as exceções antigas (preço do dia desatualizado).

## Preço por qualidade (A/B/C) — pendente
- Hoje a qualidade (A/B/C) não muda o preço. Em 12/2026 foi aplicado à mão -20% nos 42 lançamentos com qualidade B de novembro (viraram preço próprio/exceção).
- Criar algo para diferenciar o preço de acordo com a qualidade: por exemplo coeficiente por qualidade (A 100%, B 80%, C a definir), por tarefa ou global, aplicado automaticamente a lançamentos novos e quando a qualidade for alterada; mostrar no simulador e na aba Preços; relatórios com o preço base e o efetivo.
