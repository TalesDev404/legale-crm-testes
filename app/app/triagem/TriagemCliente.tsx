"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import {
  faixaDaNota,
  ROTULO_DE_COMO_CONHECEU,
  ROTULO_DO_TAMANHO,
  type ComoConheceu,
  type MotivoDaNota,
  type TamanhoDoTime,
} from "@/lib/empresas/captacao";
import { MODULOS_DO_LEGALE } from "@/lib/schemas/empresas";

export interface PedidoNaTriagem {
  id: string;
  status: "pendente" | "aprovado" | "recusado";
  source: "formulario" | "agendamento";
  name: string;
  email: string;
  phone: string | null;
  company_name: string;
  client_kind: string | null;
  team_size: TamanhoDoTime | null;
  state: string | null;
  city: string | null;
  modules: string[];
  how_found: ComoConheceu | null;
  referral_name: string | null;
  message: string | null;
  score: number;
  score_reasons: MotivoDaNota[];
  suggested_owner_user_id: string | null;
  decided_at: string | null;
  reject_reason: string | null;
  lead_id: string | null;
  account_id: string | null;
  created_at: string;
}

interface Pessoa {
  id: string;
  nome: string;
  comercial: boolean;
}

async function enviar(url: string, method: string, corpo: unknown): Promise<unknown> {
  const r = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(corpo) });
  const j = (await r.json().catch(() => null)) as { data?: unknown; error?: { message?: string } } | null;
  if (!r.ok) throw new Error(j?.error?.message ?? "Não foi possível salvar.");
  return j?.data;
}

const COR_DA_FAIXA = {
  alta: "bg-emerald-100 text-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-100",
  media: "bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-100",
  baixa: "bg-muted text-text-muted",
} as const;

const nomeDoModulo = (c: string) => MODULOS_DO_LEGALE.find((m) => m.codigo === c)?.nome ?? c;
const dataHora = (iso: string) =>
  new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

export function ListaDaTriagem({
  pedidos,
  pessoas,
  podeAgir,
}: {
  pedidos: PedidoNaTriagem[];
  pessoas: Pessoa[];
  podeAgir: boolean;
}) {
  if (pedidos.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-border p-10 text-center text-sm text-text-muted">
        Nenhum pedido aqui. Os envios do formulário do site aparecem nesta fila.
      </div>
    );
  }
  return (
    <ul className="flex flex-col gap-3" data-testid="lista-da-triagem">
      {pedidos.map((p) => (
        <CartaoDoPedido key={p.id} pedido={p} pessoas={pessoas} podeAgir={podeAgir} />
      ))}
    </ul>
  );
}

function CartaoDoPedido({ pedido: p, pessoas, podeAgir }: { pedido: PedidoNaTriagem; pessoas: Pessoa[]; podeAgir: boolean }) {
  const router = useRouter();
  const [ocupado, setOcupado] = React.useState(false);
  const [recusando, setRecusando] = React.useState(false);
  const [motivo, setMotivo] = React.useState("");
  const ordenadas = [...pessoas].sort((a, b) => Number(b.comercial) - Number(a.comercial));
  const [dono, setDono] = React.useState(p.suggested_owner_user_id ?? ordenadas[0]?.id ?? "");
  const faixa = faixaDaNota(p.score);

  async function decidir(corpo: unknown, sucesso: string) {
    setOcupado(true);
    try {
      const r = (await enviar(`/api/v1/triagem/${p.id}`, "POST", corpo)) as { lead_id?: string };
      toast.success(sucesso, r?.lead_id ? { action: { label: "Abrir negócio", onClick: () => router.push(`/app/leads/${r.lead_id}`) } } : undefined);
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Não foi possível salvar.");
      router.refresh();
    } finally {
      setOcupado(false);
    }
  }

  return (
    <li className="rounded-lg border border-border bg-surface p-4" data-testid="pedido-da-triagem">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
        <div
          className={`flex h-12 w-12 shrink-0 flex-col items-center justify-center rounded-lg ${COR_DA_FAIXA[faixa]}`}
          title="Nota de aderência"
        >
          <span className="text-lg leading-none font-semibold tabular-nums">{p.score}</span>
          <span className="text-[9px] uppercase">nota</span>
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-x-2">
            {p.account_id ? (
              <Link href={`/app/empresas/${p.account_id}`} className="font-medium text-text hover:underline">
                {p.company_name}
              </Link>
            ) : (
              <span className="font-medium text-text">{p.company_name}</span>
            )}
            <span className="text-xs text-text-muted">
              {[p.client_kind === "departamento_juridico" ? "Departamento jurídico" : p.client_kind ? "Escritório" : null,
                p.team_size ? ROTULO_DO_TAMANHO[p.team_size] : null,
                [p.city, p.state].filter(Boolean).join("/") || null]
                .filter(Boolean)
                .join(" · ")}
            </span>
            {p.source === "agendamento" ? (
              <span className="rounded-sm bg-primary/10 px-1.5 py-0.5 text-[11px] text-primary">Agendou apresentação</span>
            ) : null}
          </div>
          <p className="mt-1 text-sm text-text">
            {p.name} · <a href={`mailto:${p.email}`} className="hover:underline">{p.email}</a>
            {p.phone ? ` · ${p.phone}` : ""}
          </p>
          {p.modules.length ? (
            <p className="mt-1 text-xs text-text-muted">Interesse: {p.modules.map(nomeDoModulo).join(", ")}</p>
          ) : null}
          {p.how_found ? (
            <p className="mt-0.5 text-xs text-text-muted">
              Conheceu por: {ROTULO_DE_COMO_CONHECEU[p.how_found]}
              {p.referral_name ? ` (${p.referral_name})` : ""}
            </p>
          ) : null}
          {p.message ? <p className="mt-2 rounded-md bg-muted p-2 text-sm whitespace-pre-line text-text">{p.message}</p> : null}
          {p.score_reasons.length ? (
            <p className="mt-2 text-xs text-text-muted">
              Nota: {p.score_reasons.map((m) => `+${m.pontos} ${m.texto.toLowerCase()}`).join(" · ")}
            </p>
          ) : null}
          <p className="mt-1 text-[11px] text-text-muted">
            Recebido em {dataHora(p.created_at)}
            {p.decided_at ? ` · decidido em ${dataHora(p.decided_at)}` : ""}
            {p.reject_reason ? ` · motivo: ${p.reject_reason}` : ""}
            {p.lead_id ? (
              <>
                {" · "}
                <Link href={`/app/leads/${p.lead_id}`} className="underline-offset-2 hover:underline">
                  abrir negócio
                </Link>
              </>
            ) : null}
          </p>
        </div>
      </div>

      {p.status === "pendente" && podeAgir ? (
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-border pt-3">
          {recusando ? (
            <>
              <input
                value={motivo}
                onChange={(e) => setMotivo(e.target.value)}
                placeholder="Motivo da recusa (ex.: não é escritório, só pesquisa de preço)"
                className="min-w-0 flex-1 rounded-md border border-border bg-surface px-3 py-1.5 text-sm"
                maxLength={500}
                autoFocus
              />
              <button
                type="button"
                disabled={ocupado || motivo.trim().length < 3}
                onClick={() => decidir({ decisao: "recusar", motivo }, "Pedido recusado.")}
                className="rounded-md bg-red-600 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50"
              >
                Confirmar recusa
              </button>
              <button type="button" onClick={() => setRecusando(false)} className="text-xs text-text-muted hover:text-text">
                Cancelar
              </button>
            </>
          ) : (
            <>
              <label className="flex items-center gap-2 text-xs text-text-muted">
                Responsável
                <select
                  value={dono}
                  onChange={(e) => setDono(e.target.value)}
                  className="rounded-md border border-border bg-surface px-2 py-1.5 text-sm text-text"
                >
                  {ordenadas.map((pessoa) => (
                    <option key={pessoa.id} value={pessoa.id}>
                      {pessoa.nome}
                      {pessoa.id === p.suggested_owner_user_id ? " (sugerido)" : ""}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                disabled={ocupado || !dono}
                onClick={() => decidir({ decisao: "aprovar", owner_user_id: dono }, "Aprovado: negócio criado no funil.")}
                className="rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground disabled:opacity-50"
              >
                {ocupado ? "Salvando…" : "Aprovar e criar negócio"}
              </button>
              <button
                type="button"
                disabled={ocupado}
                onClick={() => setRecusando(true)}
                className="rounded-md border border-border px-3 py-1.5 text-xs text-text-muted hover:text-text"
              >
                Recusar
              </button>
            </>
          )}
        </div>
      ) : null}
    </li>
  );
}

export function ConfigDaCaptacao({
  origem,
  token,
  tipoId,
  tipos,
  podeConfigurar,
}: {
  origem: string;
  token: string | null;
  tipoId: string | null;
  tipos: { id: string; name: string; default_owner_user_id: string | null }[];
  podeConfigurar: boolean;
}) {
  const router = useRouter();
  const [aberto, setAberto] = React.useState(!token);
  const [ocupado, setOcupado] = React.useState(false);

  async function salvar(corpo: unknown, sucesso: string) {
    setOcupado(true);
    try {
      await enviar("/api/v1/captacao", "PATCH", corpo);
      toast.success(sucesso);
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Não foi possível salvar.");
    } finally {
      setOcupado(false);
    }
  }

  const copiar = async (texto: string) => {
    try {
      await navigator.clipboard.writeText(texto);
      toast.success("Copiado.");
    } catch {
      toast.error("Não consegui copiar; selecione e copie à mão.");
    }
  };

  const linkDoFormulario = token ? `${origem}/contato/${token}` : null;
  const linkDoAgendamento = token && tipoId ? `${origem}/agendar/${token}` : null;
  const iframe = linkDoFormulario
    ? `<iframe src="${linkDoFormulario}" style="width:100%;min-height:1100px;border:0" title="Fale com a gente"></iframe>`
    : null;

  return (
    <section className="rounded-lg border border-border bg-surface" data-testid="config-da-captacao">
      <button
        type="button"
        onClick={() => setAberto((a) => !a)}
        className="flex w-full items-center justify-between px-4 py-3 text-left text-sm font-medium text-text"
      >
        Links do formulário e do agendamento online
        <span className="text-xs text-text-muted">{aberto ? "Fechar" : token ? "Ver links" : "Configurar"}</span>
      </button>
      {aberto ? (
        <div className="flex flex-col gap-4 border-t border-border p-4 text-sm">
          {!token ? (
            <p className="text-text-muted">
              Ainda não há link público. Gere o link para pôr o formulário no site e receber pedidos aqui.
            </p>
          ) : null}

          {linkDoFormulario ? (
            <Linha rotulo="Formulário do site" valor={linkDoFormulario} onCopiar={copiar} />
          ) : null}
          {iframe ? <Linha rotulo="Código para colar no site (iframe)" valor={iframe} onCopiar={copiar} /> : null}

          <div>
            <p className="mb-1 text-xs font-medium text-text-muted">Agendamento online da apresentação</p>
            {linkDoAgendamento ? <Linha rotulo="" valor={linkDoAgendamento} onCopiar={copiar} /> : null}
            {podeConfigurar ? (
              <label className="mt-2 flex flex-wrap items-center gap-2 text-xs text-text-muted">
                Tipo de agendamento oferecido
                <select
                  value={tipoId ?? ""}
                  disabled={ocupado || !token}
                  onChange={(e) =>
                    salvar(
                      { acao: "tipo_de_agendamento", agendamento_tipo_id: e.target.value || null },
                      e.target.value ? "Agendamento online ligado." : "Agendamento online desligado.",
                    )
                  }
                  className="rounded-md border border-border bg-surface px-2 py-1.5 text-sm text-text"
                >
                  <option value="">Desligado</option>
                  {tipos.map((t) => (
                    <option key={t.id} value={t.id} disabled={!t.default_owner_user_id}>
                      {t.name}
                      {t.default_owner_user_id ? "" : " (sem responsável)"}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            <p className="mt-1 text-[11px] text-text-muted">
              Os horários saem da agenda do responsável pelo tipo (Configurações › Agenda). Compromissos do Outlook só
              bloqueiam horário depois que a agenda do Outlook for conectada.
            </p>
          </div>

          {podeConfigurar ? (
            <div>
              <button
                type="button"
                disabled={ocupado}
                onClick={() => {
                  if (token && !window.confirm("Trocar o link? O link atual para de funcionar na hora, inclusive no site.")) return;
                  void salvar({ acao: "gerar_link" }, token ? "Link trocado." : "Link criado.");
                }}
                className={
                  token
                    ? "text-xs text-text-muted underline-offset-2 hover:text-text hover:underline"
                    : "rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground"
                }
              >
                {token ? "Trocar o link (invalida o atual)" : "Gerar link público"}
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

function Linha({ rotulo, valor, onCopiar }: { rotulo: string; valor: string; onCopiar: (v: string) => void }) {
  return (
    <div>
      {rotulo ? <p className="mb-1 text-xs font-medium text-text-muted">{rotulo}</p> : null}
      <div className="flex items-center gap-2">
        <code className="min-w-0 flex-1 truncate rounded-sm bg-muted px-2 py-1.5 text-xs">{valor}</code>
        <button
          type="button"
          onClick={() => onCopiar(valor)}
          className="shrink-0 rounded-md border border-border px-2 py-1 text-xs text-text-muted hover:text-text"
        >
          Copiar
        </button>
      </div>
    </div>
  );
}
