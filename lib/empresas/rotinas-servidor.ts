/**
 * Leitura e gravação da configuração das rotinas em `organizations.settings`.
 *
 * Usa o cliente ADMIN: a RLS de `organizations` não deixa manager atualizar a
 * linha (ver `app/api/v1/settings/routing/route.ts`). Quem chama já resolveu o
 * papel e a organização de fonte confiável; aqui o filtro por id é explícito.
 *
 * A gravação relê `settings` imediatamente antes e troca só a chave
 * `legale_rotinas` — nunca reescreve o resto do objeto com uma cópia velha.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { lerConfiguracao, serializarConfiguracao, type ConfiguracaoDasRotinas } from "./rotinas";

export async function lerConfiguracaoDaOrg(admin: SupabaseClient, orgId: string): Promise<ConfiguracaoDasRotinas> {
  const { data, error } = await admin.from("organizations").select("settings").eq("id", orgId).maybeSingle();
  if (error) throw new Error(`rotinas: ${error.message}`);
  return lerConfiguracao((data as { settings: unknown } | null)?.settings ?? null);
}

export async function gravarConfiguracaoDaOrg(
  admin: SupabaseClient,
  orgId: string,
  mudar: (atual: ConfiguracaoDasRotinas) => ConfiguracaoDasRotinas,
): Promise<ConfiguracaoDasRotinas> {
  const { data, error } = await admin.from("organizations").select("settings").eq("id", orgId).maybeSingle();
  if (error) throw new Error(`rotinas: ${error.message}`);
  const settings = ((data as { settings: Record<string, unknown> | null } | null)?.settings ?? {}) as Record<
    string,
    unknown
  >;
  const nova = mudar(lerConfiguracao(settings));
  const { error: erroDeGravacao } = await admin
    .from("organizations")
    .update({ settings: { ...settings, legale_rotinas: serializarConfiguracao(nova) } })
    .eq("id", orgId);
  if (erroDeGravacao) throw new Error(`rotinas: ${erroDeGravacao.message}`);
  return nova;
}
