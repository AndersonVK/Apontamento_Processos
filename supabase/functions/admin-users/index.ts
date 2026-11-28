// Cria usuários e redefine senhas para Diretor/Gerente, sem abrir o painel do Supabase.
// A chave de administração (service role) só existe aqui, no servidor; o app nunca a vê.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { canAssignRole, canManageTarget, passwordProblem, translateAuthError, validEmail } from './rules.ts';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json(405, { error: 'Método não permitido.' });

  const url = Deno.env.get('SUPABASE_URL')!;
  const anon = Deno.env.get('SUPABASE_ANON_KEY')!;
  const service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

  // 1) quem está chamando? (token do usuário logado)
  const userClient = createClient(url, anon, {
    global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
  });
  const { data: userData, error: userErr } = await userClient.auth.getUser();
  if (userErr || !userData?.user) return json(401, { error: 'Sessão inválida. Entre novamente.' });

  // 2) é Diretor ou Gerente? (a decisão vem do banco, nunca do que o app diz)
  const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: me } = await admin
    .from('profiles')
    .select('id, role')
    .eq('user_id', userData.user.id)
    .maybeSingle();
  if (!me || (me.role !== 'director' && me.role !== 'manager')) {
    return json(403, { error: 'Apenas Diretor ou Gerente podem fazer isto.' });
  }

  let body: any;
  try {
    body = await req.json();
  } catch {
    return json(400, { error: 'Pedido inválido.' });
  }

  // ---------- criar usuário ----------
  if (body.action === 'create') {
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const role = String(body.role ?? 'worker');
    const teamId = body.team_id ? String(body.team_id) : null;

    if (!name) return json(400, { error: 'Informe o nome.' });
    if (!validEmail(email)) return json(400, { error: 'E-mail inválido.' });
    const pw = passwordProblem(body.password);
    if (pw) return json(400, { error: pw });
    if (!canAssignRole(me.role, role)) {
      return json(403, { error: 'Você não pode criar um usuário com este perfil.' });
    }
    if (teamId) {
      const { data: team } = await admin.from('teams').select('id').eq('id', teamId).maybeSingle();
      if (!team) return json(400, { error: 'Equipe não encontrada.' });
    }

    const { data: created, error: createErr } = await admin.auth.admin.createUser({
      email,
      password: body.password,
      email_confirm: true,
      user_metadata: { name },
    });
    if (createErr || !created?.user) {
      return json(400, { error: translateAuthError(createErr?.message ?? 'Não foi possível criar o usuário.') });
    }

    // o gatilho cria o perfil como Operário; aqui definimos o perfil e a equipe de verdade
    const { data: profile, error: profErr } = await admin
      .from('profiles')
      .update({ name, role, team_id: teamId })
      .eq('user_id', created.user.id)
      .select('id')
      .maybeSingle();
    if (profErr || !profile) {
      await admin.auth.admin.deleteUser(created.user.id); // não deixa usuário pela metade
      return json(500, { error: 'Não foi possível concluir o cadastro. Tente novamente.' });
    }
    return json(200, { ok: true, profile_id: profile.id });
  }

  // ---------- redefinir senha ----------
  if (body.action === 'reset_password') {
    const pw = passwordProblem(body.password);
    if (pw) return json(400, { error: pw });
    const { data: target } = await admin
      .from('profiles')
      .select('id, user_id, role')
      .eq('id', String(body.profile_id ?? ''))
      .maybeSingle();
    if (!target?.user_id) return json(404, { error: 'Usuário não encontrado.' });
    if (!canManageTarget(me.role, target.role)) {
      return json(403, { error: 'Apenas o Diretor pode redefinir a senha deste usuário.' });
    }
    const { error: updErr } = await admin.auth.admin.updateUserById(target.user_id, { password: body.password });
    if (updErr) return json(400, { error: translateAuthError(updErr.message) });
    return json(200, { ok: true });
  }

  return json(400, { error: 'Ação desconhecida.' });
});
