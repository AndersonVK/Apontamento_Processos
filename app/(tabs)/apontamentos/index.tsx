import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, FlatList, TouchableOpacity, RefreshControl, Pressable, Platform } from 'react-native';
import { useRouter, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../../../contexts/AuthContext';
import { useRoster, useTeamsOverview, RosterRow, RosterRecord } from '../../../hooks/useRoster';
import { RosterRowCard } from '../../../components/apontamento/RosterRowCard';
import { DateBar } from '../../../components/apontamento/DateBar';
import { CalendarSheet } from '../../../components/apontamento/CalendarSheet';
import { AbsenceSheet } from '../../../components/apontamento/AbsenceSheet';
import { IdleSheet } from '../../../components/apontamento/IdleSheet';
import { LoanSheet } from '../../../components/apontamento/LoanSheet';
import { BorrowSheet } from '../../../components/apontamento/BorrowSheet';
import { useEmployees } from '../../../hooks/useEmployees';
import { useOpenDays } from '../../../hooks/useOpenDays';
import { DaySheet } from '../../../components/apontamento/DaySheet';
import { Sheet, RadioRow } from '../../../components/ui/Sheet';
import { Interval, fmtMin } from '../../../lib/coverage';
import { daysAgoIso } from '../../../lib/date';
import { confirmAction, showMessage } from '../../../lib/dialog';
import * as day from '../../../lib/dayService';
import { removeOp, getOutbox, resetRejectedOps } from '../../../lib/outbox';
import { retryRejectedApontamentos, discardRejectedApontamentos, syncPending } from '../../../lib/sync';
import { getPendingSync } from '../../../lib/offline';
import { cacheGet, cacheSet } from '../../../lib/cache';
import { Colors } from '../../../constants/colors';
import { HEADER_TOP_PADDING } from '../../../constants/layout';

type Item = { type: 'row'; row: RosterRow } | { type: 'label'; text: string };

export default function ApontamentosScreen() {
  const router = useRouter();
  const { profile } = useAuth();
  const [date, setDate] = useState(daysAgoIso(0));
  const [statusOpen, setStatusOpen] = useState(false);
  const [teamOpen, setTeamOpen] = useState(false);
  const [lentOpen, setLentOpen] = useState(false);
  const [teamPick, setTeamPick] = useState('');
  // última seleção (data e equipe) lembrada neste aparelho, por usuário
  const [restored, setRestored] = useState(false);
  const viewKey = profile ? `apontamentos_view:${profile.id}` : null;
  useEffect(() => {
    if (!viewKey) return;
    let alive = true;
    cacheGet<{ date?: string; team?: string }>(viewKey).then((v) => {
      if (!alive) return;
      if (v?.date && /^\d{4}-\d{2}-\d{2}$/.test(v.date)) setDate(v.date);
      if (v?.team) setTeamPick(v.team);
      setRestored(true);
    });
    return () => { alive = false; };
  }, [viewKey]);
  useEffect(() => {
    if (viewKey && restored) cacheSet(viewKey, { date, team: teamPick });
  }, [viewKey, restored, date, teamPick]);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [selectMode, setSelectMode] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [absenceFor, setAbsenceFor] = useState<RosterRow | null>(null);
  const [idleFor, setIdleFor] = useState<{ row: RosterRow; gap?: Interval } | null>(null);
  const [loanFor, setLoanFor] = useState<{ row: RosterRow; gap?: Interval } | null>(null);
  const [borrowOpen, setBorrowOpen] = useState(false);
  const [daySheet, setDaySheet] = useState(false);
  const [calendarOpen, setCalendarOpen] = useState(false);

  const isManager = profile?.role === 'director' || profile?.role === 'manager';
  const canAdd = profile?.role === 'leader' || isManager;
  const overview = useTeamsOverview(date);
  const teamId = isManager ? (teamPick && (overview.length === 0 || overview.some((t) => t.id === teamPick)) ? teamPick : '') || profile?.team_id || overview[0]?.id || null : profile?.team_id ?? null;
  const roster = useRoster(restored ? teamId : null, date);
  const { rows, summary, team, teamDay } = roster;

  const { employees: allEmployees } = useEmployees(false);
  const openDays = useOpenDays(teamId, `${date}:${teamDay?.closed_at ?? ''}`).filter((d) => d !== date);

  useFocusEffect(useCallback(() => { roster.reload(); }, [roster.reload]));

  const members = rows.filter((r) => !r.borrowed && !r.lentOutAll);
  const lentOut = rows.filter((r) => r.lentOutAll);
  const borrowed = rows.filter((r) => r.borrowed);
  const items: Item[] = [
    ...members.map((row) => ({ type: 'row' as const, row })),
    ...(borrowed.length ? [{ type: 'label' as const, text: 'Emprestados para você' }] : []),
    ...borrowed.map((row) => ({ type: 'row' as const, row })),
  ];

  // ---- ações
  function openAdd(row: RosterRow, gap?: Interval) {
    const first = row.analysis.gaps[0];
    const g = gap ?? (row.status === 'partial' ? first : undefined);
    router.push({
      pathname: '/apontamentos/new',
      params: {
        employee_id: row.employee.id,
        employee_name: row.employee.name,
        work_date: date,
        start_time: g ? fmtMin(g.start) : row.schedule.start,
        // projeto, atividade e término ficam em branco de propósito: o líder escolhe, sem induzir ao erro
      },
    });
  }

  function openBatch() {
    const ids = Array.from(selected);
    if (!ids.length) return;
    const first = rows.find((r) => r.employee.id === ids[0]);
    router.push({
      pathname: '/apontamentos/batch',
      params: {
        employees: ids.join(','),
        work_date: date,
        // sugere a lacuna do primeiro selecionado; se não houver, a jornada inteira
        start_time: first?.status === 'partial' ? fmtMin(first.analysis.gaps[0].start) : first?.schedule.start ?? '07:00',
      },
    });
    setSelectMode(false);
    setSelected(new Set());
  }

  function toggleSelect(id: string) {
    setSelected((s) => {
      const n = new Set(s);
      n.has(id) ? n.delete(id) : n.add(id);
      return n;
    });
  }

  async function handleClose() {
    if (!teamId || !profile) return;
    // registros salvos neste aparelho e ainda não enviados: fechar antes faria o servidor recusá-los
    let waiting = 0;
    try { waiting = (await getPendingSync()).filter((p) => p.work_date === date).length; } catch {}
    const ops = await getOutbox().catch(() => []);
    waiting += ops.filter((o: any) => o.row?.work_date === date && o.table !== 'team_days').length;
    if (waiting > 0) {
      syncPending().catch(() => {});
      showMessage(
        'Ainda há envios pendentes',
        `Há ${waiting} registro(s) deste dia ainda neste aparelho, sem enviar. Espere enviar (precisa de internet) ou resolva os recusados antes de fechar o dia.`
      );
      return;
    }
    // apontamento em andamento ou sem quantidade: conclui antes de fechar (vale para todos)
    if (summary.incomplete > 0) {
      showMessage(
        'Apontamentos incompletos',
        `Há ${summary.incomplete} apontamento(s) em andamento ou sem quantidade. Conclua antes de fechar o dia (botão "Concluir" no aviso no topo).`
      );
      return;
    }
    // líder só fecha com todo mundo resolvido (lançar, justificar, falta ou emprestar); gerente/diretor podem fechar mesmo assim
    if (profile.role === 'leader' && summary.unresolved > 0) {
      const names = rows
        .filter((r) => !r.lentOutAll && (!r.borrowed || r.loansIn.length > 0) && (r.status === 'none' || r.status === 'partial'))
        .map((r) => `${r.employee.name} (${r.status === 'none' ? 'sem apontamento' : 'parcial'})`);
      showMessage(
        'Ainda há pendências',
        `Resolva antes de fechar o dia: ${names.slice(0, 6).join(', ')}${names.length > 6 ? ` e mais ${names.length - 6}` : ''}.\n\nUse Lançar, Justificar, Falta ou Emprestar.`
      );
      return;
    }
    const open = summary.partial + summary.none;
    const msg =
      open > 0 || summary.overlaps > 0
        ? `Ainda há ${summary.none} sem apontamento, ${summary.partial} parcial(is)` +
          (summary.overlaps ? ` e ${summary.overlaps} com horários sobrepostos` : '') +
          '. Fechar mesmo assim?'
        : 'Todos os funcionários estão com a jornada coberta. Fechar o dia?';
    if (await confirmAction('Fechar o dia', msg, 'Fechar o dia')) {
      await day.closeDay(teamId, date, profile.id);
    }
  }

  async function discardRejected() {
    if (!(await confirmAction('Descartar', 'Os registros e alterações recusados serão apagados do aparelho e NÃO serão enviados. Continuar?', 'Descartar', true))) return;
    const ops = await getOutbox();
    for (const o of ops.filter((x) => x.last_error)) await removeOp(o.id);
    await discardRejectedApontamentos();
  }

  async function retryRejected() {
    await resetRejectedOps();
    await retryRejectedApontamentos();
  }

  // líder não altera um dia já fechado (o banco também recusa); gerente/diretor sim
  const locked = !!teamDay?.closed_at && profile?.role === 'leader';

  const allDone = summary.total > 0 && summary.complete + summary.absent === summary.total;

  // ao completar o dia (passou de "faltando" para "todos em dia"), sugere fechar. Só quando é uma ação nova:
  // abrir um dia que já está completo não pergunta.
  const doneRef = useRef<{ key: string; done: boolean } | null>(null);
  const askedRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    const key = `${teamId}:${date}`;
    if (roster.loading || !teamId || !profile) return;
    const prev = doneRef.current;
    doneRef.current = { key, done: allDone };
    if (!prev || prev.key !== key || prev.done || !allDone) return;
    const ready =
      canAdd && !locked && !teamDay?.closed_at && summary.incomplete === 0 &&
      roster.queuedCount === 0 && roster.rejected.length === 0 && roster.rejectedRecords.length === 0 &&
      !askedRef.current.has(key);
    if (!ready) return;
    askedRef.current.add(key);
    confirmAction('Todos em dia', 'Deseja fechar o dia agora?', 'Fechar o dia').then((ok) => {
      if (ok) day.closeDay(teamId, date, profile.id);
    });
  }, [allDone, roster.loading, teamId, date, summary.incomplete, roster.queuedCount]);

  // ícone de avisos de envio: só aparece quando há algo a dizer (offline, pendências, recusas)
  const rejectedCount = roster.rejectedRecords.length + roster.rejected.length;
  const statusIcon: { name: any; fg: string; bg: string; count: number } | null =
    rejectedCount > 0 || roster.error
      ? { name: 'alert-circle', fg: Colors.danger, bg: Colors.dangerLight, count: rejectedCount + roster.queuedCount }
      : roster.queuedCount > 0
      ? { name: roster.offline ? 'cloud-offline-outline' : 'cloud-upload-outline', fg: '#b45309', bg: Colors.warningLight, count: roster.queuedCount }
      : roster.offline
      ? { name: 'cloud-offline-outline', fg: Colors.gray600, bg: Colors.gray100, count: 0 }
      : null;

  const header = (
    <View style={styles.summaryWrap}>
      {roster.needsMigration && (
        <View style={[styles.banner, styles.bannerRed]}>
          <Text style={styles.bannerRedText}>
            O banco de dados ainda não tem as tabelas da chamada do dia. Rode o arquivo 004_daily_roster.sql no Supabase.
          </Text>
        </View>
      )}

      {teamDay?.no_work && (
        <View style={[styles.banner, styles.bannerGray]}>
          <Text style={styles.bannerGrayText}>
            Dia sem trabalho{teamDay.reason ? `: ${teamDay.reason}` : ''}
          </Text>
        </View>
      )}
      {teamDay?.closed_at && (
        <View style={[styles.banner, styles.bannerGreen]}>
          <Text style={styles.bannerGreenText}>
            {locked
              ? `Dia fechado às ${new Date(teamDay.closed_at).toTimeString().slice(0, 5)}. Edição travada: só gerente ou diretor pode alterar ou reabrir.`
              : `Dia fechado às ${new Date(teamDay.closed_at).toTimeString().slice(0, 5)}`}
          </Text>
          {!locked && (
            <Pressable onPress={() => teamId && day.reopenDay(teamId, date)}>
              <Text style={styles.bannerLink}>Reabrir</Text>
            </Pressable>
          )}
        </View>
      )}

      {teamDay?.reopened_reason && !teamDay?.closed_at && (
        <View style={[styles.banner, styles.bannerGray]}>
          <Text style={styles.bannerGrayText}>{teamDay.reopened_reason}. Complete e feche o dia de novo.</Text>
        </View>
      )}
      {summary.incomplete > 0 && teamId && !locked && (
        <Pressable
          style={[styles.banner, styles.bannerAmber]}
          onPress={() => router.push({ pathname: '/apontamentos/concluir', params: { team_id: teamId, date } })}
        >
          <Text style={styles.bannerAmberText}>
            {summary.incomplete === 1 ? '1 apontamento em andamento ou sem quantidade' : `${summary.incomplete} apontamentos em andamento ou sem quantidade`}
          </Text>
          <Text style={styles.bannerLink}>Concluir</Text>
        </Pressable>
      )}
      {openDays.length > 0 && (
        <Pressable style={[styles.banner, styles.bannerGray]} onPress={() => setDate(openDays[0])}>
          <Text style={styles.bannerGrayText}>
            {openDays.length === 1 ? '1 dia em aberto' : `${openDays.length} dias em aberto`}:{' '}
            {openDays.slice(0, 4).map((d) => d.split('-').reverse().slice(0, 2).join('/')).join(', ')}
            {openDays.length > 4 ? '…' : ''}
          </Text>
          <Text style={styles.bannerLink}>Abrir</Text>
        </Pressable>
      )}

    </View>
  );

  const footer = (
    <View style={styles.footer}>
      {lentOut.length > 0 && (
        <View style={styles.lentBox}>
          <Pressable style={styles.lentHead} onPress={() => setLentOpen((v) => !v)}>
            <Ionicons name="swap-horizontal-outline" size={16} color={Colors.gray600} />
            <Text style={styles.lentTitle}>
              {lentOut.length} emprestado{lentOut.length > 1 ? 's' : ''} para outra equipe
            </Text>
            <Ionicons name={lentOpen ? 'chevron-up' : 'chevron-down'} size={16} color={Colors.gray400} />
          </Pressable>
          {lentOpen &&
            lentOut.map((r) => (
              <View key={r.employee.id} style={styles.lentRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.lentName} numberOfLines={1}>{r.employee.name}</Text>
                  <Text style={styles.lentSub}>
                    {r.loansOut.map((l) => `${l.toName} · ${l.start}–${l.end}`).join(' e ')}
                  </Text>
                </View>
                {canAdd && !locked && (
                  <Pressable
                    onPress={async () => {
                      if (await confirmAction('Desfazer', `Desfazer o empréstimo de ${r.employee.name}?`, 'Desfazer', true)) {
                        r.loansOut.forEach((l) => day.deleteLoan(l.id));
                      }
                    }}
                  >
                    <Text style={[styles.bannerLink, { color: Colors.danger }]}>Desfazer</Text>
                  </Pressable>
                )}
              </View>
            ))}
        </View>
      )}
      {canAdd && !locked && rows.length > 0 && (
        <>
          <TouchableOpacity style={styles.footBtn} onPress={() => { setSelectMode((v) => !v); setSelected(new Set()); }}>
            <Ionicons name="checkbox-outline" size={18} color={Colors.gray700} />
            <Text style={styles.footBtnText}>{selectMode ? 'Cancelar seleção' : 'Selecionar vários'}</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.footBtn} onPress={() => setDaySheet(true)}>
            <Ionicons name="options-outline" size={18} color={Colors.gray700} />
            <Text style={styles.footBtnText}>Opções do dia</Text>
          </TouchableOpacity>
          {!teamDay?.closed_at && (
            <TouchableOpacity style={[styles.footBtn, styles.footBtnPrimary]} onPress={handleClose}>
              <Ionicons name="lock-closed-outline" size={18} color={Colors.white} />
              <Text style={[styles.footBtnText, { color: Colors.white }]}>Fechar o dia</Text>
            </TouchableOpacity>
          )}
        </>
      )}
    </View>
  );

  return (
    <View style={styles.container}>
      <View style={styles.top}>
        <DateBar
          date={date}
          onChange={setDate}
          onOpenCalendar={() => setCalendarOpen(true)}
          quick={false}
          left={
            <>
              {team?.name ? (
                isManager && overview.length > 1 ? (
                  <TouchableOpacity style={styles.teamBtn} onPress={() => setTeamOpen(true)} accessibilityLabel="Trocar de equipe">
                    <Text style={styles.teamText} numberOfLines={1}>{team.name}</Text>
                    <Ionicons name="chevron-down" size={12} color={Colors.gray500} />
                  </TouchableOpacity>
                ) : (
                  <View style={styles.teamBtn}>
                    <Text style={styles.teamText} numberOfLines={1}>{team.name}</Text>
                  </View>
                )
              ) : null}
            </>
          }
          right={
            <>
              {statusIcon && (
                <TouchableOpacity style={[styles.iconBtn, { backgroundColor: statusIcon.bg }]} onPress={() => setStatusOpen(true)} accessibilityLabel="Avisos de envio">
                  <Ionicons name={statusIcon.name} size={20} color={statusIcon.fg} />
                  {statusIcon.count > 0 && (
                    <View style={[styles.badge, { backgroundColor: statusIcon.fg }]}>
                      <Text style={styles.badgeText}>{statusIcon.count}</Text>
                    </View>
                  )}
                </TouchableOpacity>
              )}
              {canAdd && !locked && (
                <TouchableOpacity style={styles.addBtn} onPress={() => setBorrowOpen(true)} accessibilityLabel="Pegar emprestado">
                  <Ionicons name="person-add-outline" size={18} color={Colors.white} />
                </TouchableOpacity>
              )}
            </>
          }
        />
        {summary.total > 0 && !teamDay?.no_work && (
          <View style={styles.progressRow}>
            <View style={styles.progressTrack}>
              <View style={[styles.progressFill, { width: `${Math.round(((summary.complete + summary.absent) / summary.total) * 100)}%` as any }]} />
            </View>
            <Text style={styles.progressText}>{allDone ? '✓ Todos em dia' : `${summary.complete + summary.absent} de ${summary.total}`}</Text>
          </View>
        )}
      </View>

      {!canAdd ? (
        <Text style={styles.empty}>Seu perfil não registra apontamentos.</Text>
      ) : (
        <>
          <FlatList
            data={items}
            keyExtractor={(it, i) => (it.type === 'row' ? it.row.employee.id : `l${i}`)}
            contentContainerStyle={styles.list}
            refreshControl={<RefreshControl refreshing={roster.loading} onRefresh={roster.reload} tintColor={Colors.primary} />}
            ListHeaderComponent={header}
            ListFooterComponent={footer}
            renderItem={({ item }) =>
              item.type === 'label' ? (
                <Text style={styles.sectionLabel}>{item.text}</Text>
              ) : (
                <RosterRowCard
                  row={item.row}
                  expanded={expanded === item.row.employee.id}
                  onToggle={() =>
                    selectMode
                      ? toggleSelect(item.row.employee.id)
                      : setExpanded((cur) => (cur === item.row.employee.id ? null : item.row.employee.id))
                  }
                  selectMode={selectMode}
                  readOnly={locked}
                  selected={selected.has(item.row.employee.id)}
                  canOpenRecord={(r: RosterRecord) => r.synced && (r.mine || isManager)}
                  onOpenRecord={(r) => router.push(`/apontamentos/${r.id}`)}
                  onAdd={(gap) => openAdd(item.row, gap)}
                  onJustify={(gap) => setIdleFor({ row: item.row, gap })}
                  onAbsence={() => setAbsenceFor(item.row)}
                  onLend={() => setLoanFor({ row: item.row })}
                  onDeleteLoan={async (id) => {
                    if (await confirmAction('Desfazer', 'Desfazer este empréstimo?', 'Desfazer', true)) day.deleteLoan(id);
                  }}
                  onDeleteIdle={async (id) => {
                    if (await confirmAction('Remover', 'Remover esta justificativa de horário?', 'Remover', true)) {
                      day.deleteIdleBlock(id);
                    }
                  }}
                />
              )
            }
            ListEmptyComponent={
              !roster.loading ? (
                <Text style={styles.empty}>
                  {teamId
                    ? 'Esta equipe ainda não tem funcionários. Cadastre em Funcionários.'
                    : isManager
                    ? 'Crie uma equipe em Configurações → Equipes.'
                    : 'Você ainda não está em uma equipe. Peça a um gerente para definir sua equipe.'}
                </Text>
              ) : null
            }
          />
          {selectMode && (
            <View style={styles.selectBar}>
              <Text style={styles.selectText}>{selected.size} selecionado(s)</Text>
              <TouchableOpacity
                style={[styles.selectGo, selected.size === 0 && { opacity: 0.4 }]}
                disabled={selected.size === 0}
                onPress={openBatch}
              >
                <Text style={styles.selectGoText}>Lançar para todos</Text>
              </TouchableOpacity>
            </View>
          )}
        </>
      )}

      <Sheet visible={statusOpen} title="Envios e avisos" onClose={() => setStatusOpen(false)}>
        {roster.offline ? (
          <Text style={styles.sheetLine}>Sem internet: mostrando os dados guardados no aparelho. Tudo o que você fizer fica guardado e é enviado quando a conexão voltar.</Text>
        ) : (
          <Text style={styles.sheetLine}>Com internet.</Text>
        )}
        {roster.queuedCount > 0 && (
          <Text style={[styles.sheetLine, { color: '#b45309', fontWeight: '700' }]}>
            {roster.queuedCount} alteraç{roster.queuedCount > 1 ? 'ões aguardam' : 'ão aguarda'} envio.
          </Text>
        )}
        {roster.error ? <Text style={[styles.sheetLine, { color: Colors.danger }]}>{roster.error}</Text> : null}
        {rejectedCount > 0 && (
          <View style={{ gap: 6 }}>
            <Text style={[styles.sheetLine, { color: Colors.danger, fontWeight: '700' }]}>
              ⚠ O servidor não aceitou {rejectedCount} item(ns) feito(s) neste aparelho:
            </Text>
            {roster.rejectedRecords.map((r) => (
              <Text key={r.id} style={[styles.sheetLine, { color: Colors.danger }]}>• {r.label}: {r.error}</Text>
            ))}
            {roster.rejected.map((m, i) => (
              <Text key={`o${i}`} style={[styles.sheetLine, { color: Colors.danger }]}>• {m}</Text>
            ))}
            <View style={{ flexDirection: 'row', gap: 20, marginTop: 4 }}>
              <Pressable onPress={retryRejected}><Text style={styles.bannerLink}>Tentar de novo</Text></Pressable>
              <Pressable onPress={discardRejected}><Text style={[styles.bannerLink, { color: Colors.danger }]}>Descartar</Text></Pressable>
            </View>
          </View>
        )}
        {!roster.offline && roster.queuedCount > 0 && (
          <Pressable onPress={() => syncPending().catch(() => {})}><Text style={styles.bannerLink}>Enviar agora</Text></Pressable>
        )}
      </Sheet>

      <Sheet visible={teamOpen} title="Equipe" onClose={() => setTeamOpen(false)}>
        {overview.map((t) => (
          <RadioRow
            key={t.id}
            label={`${t.name}${t.closed ? '  ✓ fechado' : ''}`}
            selected={t.id === teamId}
            onPress={() => { setTeamPick(t.id); setTeamOpen(false); }}
          />
        ))}
      </Sheet>

      <CalendarSheet
        visible={calendarOpen}
        selected={date}
        teamId={teamId}
        onSelect={(iso) => { setDate(iso); setCalendarOpen(false); }}
        onClose={() => setCalendarOpen(false)}
      />

      <AbsenceSheet
        visible={!!absenceFor}
        employeeName={absenceFor?.employee.name ?? ''}
        existing={absenceFor?.absence ?? null}
        onClose={() => setAbsenceFor(null)}
        onSave={async (reason, note) => {
          if (!absenceFor || !profile) return;
          if (absenceFor.records.length > 0) {
            const ok = await confirmAction(
              'Funcionário com apontamentos',
              `${absenceFor.employee.name} já tem horário apontado hoje. Registrar falta mesmo assim?`,
              'Registrar falta'
            );
            if (!ok) return;
          }
          await day.setAbsence({ employeeId: absenceFor.employee.id, date, reason, note, createdBy: profile.id });
          setAbsenceFor(null);
        }}
        onRemove={async () => {
          if (absenceFor) await day.clearAbsence(absenceFor.employee.id, date);
          setAbsenceFor(null);
        }}
      />

      <IdleSheet
        visible={!!idleFor}
        employeeName={idleFor?.row.employee.name ?? ''}
        defaultStart={
          idleFor?.gap ? fmtMin(idleFor.gap.start) : idleFor?.row.analysis.gaps[0] ? fmtMin(idleFor.row.analysis.gaps[0].start) : idleFor?.row.schedule.start ?? ''
        }
        defaultEnd={
          idleFor?.gap ? fmtMin(idleFor.gap.end) : idleFor?.row.analysis.gaps[0] ? fmtMin(idleFor.row.analysis.gaps[0].end) : idleFor?.row.schedule.end ?? ''
        }
        onClose={() => setIdleFor(null)}
        onSave={async (start, end, reason, note) => {
          if (!idleFor || !profile) return;
          await day.addIdleBlock({ employeeId: idleFor.row.employee.id, date, start, end, reason, note, createdBy: profile.id });
          setIdleFor(null);
        }}
      />

      <BorrowSheet
        visible={borrowOpen}
        teamName={team?.name ?? 'a equipe'}
        options={allEmployees
          .filter((e) => e.active && !e.no_tracking && !rows.some((r) => r.employee.id === e.id))
          .map((e) => ({ id: e.id, name: e.name, teamName: e.team?.name ?? null }))}
        defaultStart={team?.shift_start ? team.shift_start.slice(0, 5) : '07:00'}
        defaultEnd={team?.shift_end ? team.shift_end.slice(0, 5) : '17:00'}
        onClose={() => setBorrowOpen(false)}
        onSave={async (employeeId, start, end) => {
          if (!teamId || !profile) return;
          const emp = allEmployees.find((e) => e.id === employeeId);
          await day.addLoan({ employeeId, date, start, end, fromTeamId: emp?.team_id ?? null, toTeamId: teamId, createdBy: profile.id });
          setBorrowOpen(false);
        }}
      />

      <LoanSheet
        visible={!!loanFor}
        employeeName={loanFor?.row.employee.name ?? ''}
        teams={roster.teams.filter((t) => t.id !== (loanFor?.row.employee.teamId ?? teamId))}
        defaultStart={loanFor?.row.analysis.gaps[0] ? fmtMin(loanFor.row.analysis.gaps[0].start) : loanFor?.row.schedule.start ?? ''}
        defaultEnd={loanFor?.row.analysis.gaps[0] ? fmtMin(loanFor.row.analysis.gaps[0].end) : loanFor?.row.schedule.end ?? ''}
        onClose={() => setLoanFor(null)}
        onSave={async (toTeamId, start, end) => {
          if (!loanFor || !profile) return;
          await day.addLoan({
            employeeId: loanFor.row.employee.id,
            date,
            start,
            end,
            fromTeamId: loanFor.row.employee.teamId,
            toTeamId,
            createdBy: profile.id,
          });
          setLoanFor(null);
        }}
      />

      <DaySheet
        visible={daySheet}
        team={team}
        teamDay={teamDay}
        onClose={() => setDaySheet(false)}
        onSave={async (patch) => {
          if (!teamId) return;
          if (patch.no_work && summary.complete + summary.partial > 0) {
            const ok = await confirmAction(
              'Dia sem trabalho',
              'Já existem apontamentos neste dia. Marcar como dia sem trabalho mesmo assim?',
              'Marcar'
            );
            if (!ok) return;
          }
          try {
            await day.setTeamDay(teamId, date, patch);
            setDaySheet(false);
          } catch (e: any) {
            showMessage('Erro', e?.message ?? 'Não foi possível salvar.');
          }
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.background },
  top: {
    backgroundColor: Colors.white, borderBottomWidth: 1, borderBottomColor: Colors.border,
    paddingTop: HEADER_TOP_PADDING, paddingBottom: 6,
  },
  teamBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 3, minWidth: 58, maxWidth: 84, height: 34, paddingHorizontal: 9, justifyContent: 'center',
    borderRadius: 17, backgroundColor: Colors.gray100,
  },
  teamText: { flexShrink: 1, fontSize: 12, fontWeight: '700', color: Colors.gray700 },
  iconBtn: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  badge: {
    position: 'absolute', top: -3, right: -3, minWidth: 16, height: 16, borderRadius: 8, paddingHorizontal: 3,
    alignItems: 'center', justifyContent: 'center',
  },
  badgeText: { color: Colors.white, fontSize: 10, fontWeight: '800' },
  addBtn: {
    width: 34, height: 34, borderRadius: 17, backgroundColor: Colors.primary,
    alignItems: 'center', justifyContent: 'center',
  },
  progressRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingTop: 6 },
  progressTrack: { flex: 1, height: 8, borderRadius: 4, backgroundColor: Colors.gray200, overflow: 'hidden' },
  progressFill: { height: 8, borderRadius: 4, backgroundColor: Colors.primary },
  progressText: { fontSize: 13, fontWeight: '700', color: Colors.text },
  lentBox: { backgroundColor: Colors.white, borderRadius: 10, borderWidth: 1, borderColor: Colors.border, padding: 10, gap: 8 },
  lentHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  lentTitle: { flex: 1, fontSize: 13, fontWeight: '600', color: Colors.gray600 },
  lentRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingTop: 8, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: Colors.border },
  lentName: { fontSize: 14, fontWeight: '600', color: Colors.text },
  lentSub: { fontSize: 12, color: Colors.textSecondary, marginTop: 1 },
  sheetLine: { fontSize: 14, color: Colors.text, lineHeight: 20 },
  list: { padding: 12, gap: 8, paddingBottom: 120 },
  summaryWrap: { gap: 8, marginBottom: 4 },
  summary: {
    backgroundColor: Colors.white, borderRadius: 12, padding: 14, borderWidth: 1, borderColor: Colors.border, gap: 8,
  },
  summaryTitle: { fontSize: 17, fontWeight: '700', color: Colors.text },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  pill: { fontSize: 12, fontWeight: '700', paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6, overflow: 'hidden' },
  pillAmber: { backgroundColor: Colors.warningLight, color: '#b45309' },
  pillGray: { backgroundColor: Colors.gray100, color: Colors.gray600 },
  pillRed: { backgroundColor: Colors.dangerLight, color: Colors.danger },
  banner: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: 10, borderRadius: 10 },
  bannerRed: { backgroundColor: Colors.dangerLight },
  bannerRedText: { flex: 1, color: Colors.danger, fontSize: 12, fontWeight: '600' },
  bannerGray: { backgroundColor: Colors.gray100 },
  bannerGrayText: { flex: 1, color: Colors.gray600, fontSize: 12, fontWeight: '600' },
  bannerAmber: { backgroundColor: Colors.warningLight },
  bannerAmberText: { flex: 1, color: '#b45309', fontSize: 12, fontWeight: '600' },
  bannerGreen: { backgroundColor: Colors.primaryLight },
  bannerGreenText: { flex: 1, color: Colors.primaryDark, fontSize: 12, fontWeight: '600' },
  bannerLink: { color: Colors.primaryDark, fontWeight: '700', fontSize: 12 },
  sectionLabel: { fontSize: 12, fontWeight: '700', color: Colors.textSecondary, textTransform: 'uppercase', marginTop: 8 },
  empty: { textAlign: 'center', color: Colors.gray400, padding: 40, fontSize: 14 },
  footer: { gap: 8, marginTop: 8 },
  footBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, padding: 12,
    borderRadius: 10, backgroundColor: Colors.white, borderWidth: 1, borderColor: Colors.border,
  },
  footBtnPrimary: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  footBtnText: { fontSize: 14, fontWeight: '600', color: Colors.gray700 },
  selectBar: {
    position: 'absolute', left: 12, right: 12, bottom: 12, flexDirection: 'row', alignItems: 'center',
    justifyContent: 'space-between', backgroundColor: Colors.gray800, borderRadius: 12, padding: 12,
  },
  selectText: { color: Colors.white, fontWeight: '600' },
  selectGo: { backgroundColor: Colors.primary, paddingHorizontal: 14, paddingVertical: 10, borderRadius: 8 },
  selectGoText: { color: Colors.white, fontWeight: '700' },
});
