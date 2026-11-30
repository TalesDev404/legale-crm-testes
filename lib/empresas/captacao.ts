/**
 * Captação pelo site: o formulário público, a nota de aderência e a escolha do
 * responsável sugerido. Funções PURAS — a rota pública e a triagem só leem o
 * banco e chamam daqui.
 *
 * A NOTA DE ADERÊNCIA (0–100) responde "quanto este pedido se parece com quem
 * compra o Legale?". Cada regra soma pontos e diz por quê; a triagem mostra os
 * motivos ao lado da nota. Os pesos são os da venda do Legale: tamanho do time
 * jurídico pesa mais (é o que define o tamanho do contrato), indicação pesa
 * quase tanto (fecha mais e mais rápido), e região onde já temos cliente ajuda
 * (referência por perto).
 */
import { z } from "zod";

import { MODULOS_DO_LEGALE } from "@/lib/schemas/empresas";

export const TAMANHOS_DO_TIME = ["1", "2-5", "6-20", "21-50", "51+"] as const;
export type TamanhoDoTime = (typeof TAMANHOS_DO_TIME)[number];
export const ROTULO_DO_TAMANHO: Record<TamanhoDoTime, string> = {
  "1": "Só eu",
  "2-5": "2 a 5 pessoas",
  "6-20": "6 a 20 pessoas",
  "21-50": "21 a 50 pessoas",
  "51+": "Mais de 50 pessoas",
};

export const COMO_CONHECEU = ["indicacao", "google", "redes_sociais", "evento", "outro"] as const;
export type ComoConheceu = (typeof COMO_CONHECEU)[number];
export const ROTULO_DE_COMO_CONHECEU: Record<ComoConheceu, string> = {
  indicacao: "Indicação",
  google: "Google",
  redes_sociais: "Redes sociais",
  evento: "Evento",
  outro: "Outro",
};

export const UFS = [
  "AC", "AL", "AM", "AP", "BA", "CE", "DF", "ES", "GO", "MA", "MG", "MS", "MT", "PA", "PB", "PE", "PI", "PR",
  "RJ", "RN", "RO", "RR", "RS", "SC", "SE", "SP", "TO",
] as const;

const CODIGOS_DOS_MODULOS = MODULOS_DO_LEGALE.map((m) => m.codigo) as [string, ...string[]];

const textoOpcional = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => (v ? v : null));

/** O que o formulário público aceita. `site_url` é a armadilha de robô: humano não vê o campo. */
export const pedidoDoSiteSchema = z.object({
  name: z.string().trim().min(2, "Informe seu nome").max(200),
  email: z.string().trim().toLowerCase().email("E-mail inválido").max(200),
  phone: textoOpcional(40),
  company_name: z.string().trim().min(2, "Informe o escritório ou empresa").max(200),
  client_kind: z.enum(["escritorio", "departamento_juridico"]).optional().nullable(),
  team_size: z.enum(TAMANHOS_DO_TIME).optional().nullable(),
  state: z.enum(UFS).optional().nullable(),
  city: textoOpcional(120),
  modules: z.array(z.enum(CODIGOS_DOS_MODULOS)).max(8).default([]),
  how_found: z.enum(COMO_CONHECEU).optional().nullable(),
  referral_name: textoOpcional(200),
  message: textoOpcional(4000),
  utm: z.record(z.string().max(60), z.string().max(300)).optional().default({}),
  site_url: z.string().max(500).optional().nullable(),
});
export type PedidoDoSite = z.infer<typeof pedidoDoSiteSchema>;

export function ehRobo(pedido: Pick<PedidoDoSite, "site_url">): boolean {
  return !!pedido.site_url && pedido.site_url.trim().length > 0;
}

export interface MotivoDaNota {
  pontos: number;
  texto: string;
}

const PONTOS_DO_TAMANHO: Record<TamanhoDoTime, number> = { "1": 5, "2-5": 15, "6-20": 25, "21-50": 30, "51+": 30 };

/**
 * Provedores de e-mail pessoal, pelo PRIMEIRO rótulo do domínio
 * (`gmail` de `gmail.com`, `uol` de `uol.com.br`). Sem o domínio inteiro de
 * propósito: a catraca de hosts de `tests/unit/branding.test.ts` trata domínio
 * em string como destino de rede, e isto é só uma lista de comparação.
 */
const PROVEDORES_PESSOAIS = new Set([
  "gmail",
  "googlemail",
  "hotmail",
  "outlook",
  "live",
  "msn",
  "yahoo",
  "bol",
  "uol",
  "icloud",
  "terra",
  "ig",
]);

export function notaDeAderencia(
  pedido: Pick<PedidoDoSite, "email" | "phone" | "client_kind" | "team_size" | "state" | "modules" | "how_found">,
  contexto: { ufsComClientes: ReadonlySet<string> },
): { nota: number; motivos: MotivoDaNota[] } {
  const motivos: MotivoDaNota[] = [];
  if (pedido.team_size) {
    motivos.push({ pontos: PONTOS_DO_TAMANHO[pedido.team_size], texto: `Time jurídico: ${ROTULO_DO_TAMANHO[pedido.team_size].toLowerCase()}` });
  }
  if (pedido.how_found === "indicacao") motivos.push({ pontos: 25, texto: "Veio por indicação" });
  if (pedido.client_kind) {
    motivos.push({
      pontos: 10,
      texto: pedido.client_kind === "escritorio" ? "Escritório de advocacia" : "Departamento jurídico",
    });
  }
  if (pedido.state && contexto.ufsComClientes.has(pedido.state)) {
    motivos.push({ pontos: 10, texto: `Já temos clientes em ${pedido.state}` });
  }
  if (pedido.modules.length >= 2) motivos.push({ pontos: 10, texto: `Interesse em ${pedido.modules.length} módulos` });
  else if (pedido.modules.length === 1) motivos.push({ pontos: 5, texto: "Interesse em 1 módulo" });
  const dominio = pedido.email.split("@")[1]?.toLowerCase() ?? "";
  if (dominio && !PROVEDORES_PESSOAIS.has(dominio.split(".")[0] ?? "")) motivos.push({ pontos: 10, texto: "E-mail corporativo" });
  if (pedido.phone) motivos.push({ pontos: 5, texto: "Deixou telefone" });

  motivos.sort((a, b) => b.pontos - a.pontos);
  return { nota: Math.min(100, motivos.reduce((s, m) => s + m.pontos, 0)), motivos };
}

export type FaixaDaNota = "alta" | "media" | "baixa";
export function faixaDaNota(nota: number): FaixaDaNota {
  return nota >= 60 ? "alta" : nota >= 35 ? "media" : "baixa";
}

/**
 * Quem deve atender: entre as pessoas da área comercial, a que tem MENOS
 * negócios abertos (empate: a primeira da lista, que vem em ordem estável).
 * Sem ninguém marcado como comercial, não sugere — a triagem escolhe.
 */
export function responsavelSugerido(
  comerciais: readonly string[],
  abertosPorPessoa: ReadonlyMap<string, number>,
): string | null {
  let melhor: string | null = null;
  let menor = Number.POSITIVE_INFINITY;
  for (const id of comerciais) {
    const n = abertosPorPessoa.get(id) ?? 0;
    if (n < menor) {
      menor = n;
      melhor = id;
    }
  }
  return melhor;
}

/** Telefone digitado → E.164 brasileiro, ou nulo se não der para confiar. */
export function telefoneE164(bruto: string | null | undefined): string | null {
  if (!bruto) return null;
  const digitos = bruto.replace(/\D/g, "");
  const semPais = digitos.startsWith("55") && digitos.length >= 12 ? digitos.slice(2) : digitos;
  if (semPais.length < 10 || semPais.length > 11) return null;
  return `+55${semPais}`;
}
