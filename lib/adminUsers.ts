import { supabase } from './supabase';

/** Chama a função segura do servidor (criar usuário / redefinir senha). Lança Error com mensagem em português. */
export async function callAdminUsers(body: Record<string, unknown>): Promise<void> {
  const { error } = await supabase.functions.invoke('admin-users', { body });
  if (!error) return;
  let message = 'Não foi possível concluir. Verifique a internet e tente novamente.';
  try {
    const ctx = (error as any).context;
    if (ctx && typeof ctx.json === 'function') {
      const j = await ctx.json();
      if (j?.error) message = String(j.error);
    }
  } catch {
    // mantém a mensagem padrão
  }
  throw new Error(message);
}

/** Senha temporária legível (sem letras que se confundem: 0/O, 1/l/I). */
export function generatePassword(length = 10): string {
  const chars = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = new Uint32Array(length);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < length; i++) bytes[i] = Math.floor(Math.random() * 4294967296);
  }
  return Array.from(bytes, (b) => chars[b % chars.length]).join('');
}
