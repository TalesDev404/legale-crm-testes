"use client";

import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";
import { useRef, useState } from "react";
import { TriangleAlert } from "lucide-react";

import { useT } from "@/hooks/i18n/useT";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useLeadTimeline } from "@/hooks/leads/useLeadTimeline";
import type { Lead } from "@/lib/types/leads";
import { valorDoCard } from "@/lib/leads/valor-do-card";
import { ConversaNoDossie } from "./ConversaNoDossie";
import { LeadFieldsForm } from "./LeadFieldsForm";
import { ScoreSlot } from "./ScoreSlot";
import { LeadTimeline } from "./LeadTimeline";
import { PropostasDoNegocio } from "./PropostasDoNegocio";
import { OwnerBadge } from "./OwnerBadge";
import { ResponsavelEEmpresa } from "./ResponsavelEEmpresa";
import { resolveLeadOwner } from "@/lib/kanban/owner";
import type { CustomFieldDef } from "@/components/contacts/CustomFieldsEditor";

interface Props {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  lead: Lead;
  pipelineId: string;
  fieldDefs?: CustomFieldDef[];
  stageName: string;
  /** Prazo da etapa em horas (`crm_stages.expected_duration_hours`). */
  stagePrazoHoras?: number | null;
  ownerNames?: Map<string, string | null>;
}

/** "3 dias na etapa · prazo 7", em vermelho quando passou do prazo. */
function TempoNaEtapa({ desde, prazoHoras }: { desde: string; prazoHoras: number | null }) {
  const [agora] = useState(() => Date.now());
  const dias = Math.max(0, Math.floor((agora - Date.parse(desde)) / 86_400_000));
  const prazoDias = prazoHoras ? Math.ceil(prazoHoras / 24) : null;
  const passou = prazoDias != null && dias > prazoDias;
  return (
    <span
      className={passou ? "font-medium text-red-600 dark:text-red-400" : "text-text-muted"}
      data-testid="tempo-na-etapa"
    >
      {dias === 0 ? "Entrou hoje na etapa" : `${dias} dia${dias === 1 ? "" : "s"} na etapa`}
      {prazoDias != null ? ` · prazo ${prazoDias}` : ""}
      {passou ? " · atrasado" : ""}
    </span>
  );
}

function formatBRL(cents: number | null, currency: string | null, showCents = false): string {
  if (cents === null) return "—";
  try {
    return new Intl.NumberFormat("pt-BR", {
      style: "currency",
      currency: currency ?? "BRL",
      minimumFractionDigits: showCents ? 2 : 0,
      maximumFractionDigits: showCents ? 2 : 0,
    }).format(cents / 100);
  } catch {
    return `R$ ${(cents / 100).toFixed(showCents ? 2 : 0)}`;
  }
}

/**
 * O dossiê do negócio: cabeçalho vivo → timeline → campos.
 *
 * A ORDEM É a mudança em relação ao diálogo de edição: quem abre um lead quer
 * primeiro saber O QUE ACONTECEU, e só depois mexer. O formulário íntegro fica
 * por último, e o cabeçalho tem um atalho para ele — ordem preservada, custo de
 * rolagem resolvido.
 *
 * SALVAR NÃO FECHA. Quem edita precisa ver a atividade que acabou de gerar
 * entrar na timeline; fechar esconderia o registro justamente de quem o
 * produziu, e a funcionalidade que prova "sua ação fica registrada" provaria
 * isso para todo mundo menos para o autor.
 */
export function LeadDossier({
  open,
  onOpenChange,
  lead,
  pipelineId,
  fieldDefs = [],
  stageName,
  stagePrazoHoras = null,
  ownerNames,
}: Props) {
  const tagDoIdioma = useTagDeIdioma();
  const t = useT();
  const campos = useRef<HTMLDivElement | null>(null);
  const timeline = useLeadTimeline(open ? lead.id : null, lead.contact_id);
  const owner = resolveLeadOwner(lead, ownerNames);
  const score = lead.score ?? null;
  const valor = valorDoCard(lead);

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="flex w-full flex-col gap-0 overflow-y-auto sm:max-w-md"
        // Observável pelo mesmo motivo do board: "a assinatura morreu" e "nada
        // aconteceu" têm a mesma aparência, que é silêncio.
        data-realtime-status={timeline.realtimeStatus.toLowerCase()}
        // Observável como no board: "a entrega morreu" e "nada aconteceu"
        // têm a mesma aparência, e no dossiê a segunda é ainda mais crível —
        // negócio sem novidade é um estado normal.
        data-refetch-divergencias={timeline.seguranca.divergencias}
      >
        <SheetHeader className="pb-3">
          <SheetTitle className="text-base leading-6">{lead.title}</SheetTitle>
          {lead.account ? (
            <p className="text-sm text-text-muted" data-testid="dossie-empresa">
              {lead.account.name}
            </p>
          ) : null}
        </SheetHeader>

        {/* ① cabeçalho vivo */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-border pb-3 text-xs">
          <span className="font-medium text-text tabular-nums">
            {formatBRL(valor.cents, valor.currency, valor.fromProposals)}
          </span>
          {valor.fromProposals ? <span className="text-text-muted">/ mês · propostas</span> : null}
          {valor.fromProposals ? (
            <span className="text-text-muted tabular-nums">
              Valor único: {formatBRL(valor.oneTimeCents, "BRL", true)}
            </span>
          ) : null}
          <span className="text-text-muted">{stageName}</span>
          {lead.status === "open" ? (
            <TempoNaEtapa desde={lead.stage_changed_at ?? lead.created_at} prazoHoras={stagePrazoHoras} />
          ) : null}
          <OwnerBadge
            ownerKind={owner.kind}
            ownerName={owner.name}
            agentVersion={owner.agentVersion}
          />
          {score && (
            // O MESMO componente do card, não uma cópia do medidor.
            // "Superfície nova herda as decisões da antiga" só vale como
            // mecanismo: herdar por cópia é como as duas listas do evidence —
            // funciona hoje e diverge no mês em que alguém mudar um dos dois.
            // De brinde, o rótulo honesto da âncora ("registro que sustenta",
            // nunca "momento da conversa") vem junto, sem eu reescrever nada.
            <ScoreSlot
              probability={score.probability}
              band={score.band}
              reason={score.reason}
              factors={score.factors.slice(0, 3)}
            />
          )}

          <button
            type="button"
            onClick={() => campos.current?.scrollIntoView({ behavior: "smooth", block: "start" })}
            className="ml-auto text-text-muted underline-offset-2 hover:text-text hover:underline"
          >
            {t("Editar campos")}
          </button>
        </div>

        {/* De quem é o negócio: responsável e empresa, editáveis aqui. */}
        <ResponsavelEEmpresa lead={lead} pipelineId={pipelineId} nomeDoDono={owner.name} />

        {/* Alertas de risco — os mesmos do selo do card, por extenso. */}
        {lead.status === "open" && (lead.alertas?.length ?? 0) > 0 ? (
          <section aria-label={t("Alertas de risco")} className="mt-3 rounded-lg border border-border p-3" data-testid="dossie-risco">
            <h3 className="mb-1.5 flex items-center gap-1.5 text-xs font-medium tracking-wide text-text-muted uppercase">
              <TriangleAlert aria-hidden className="h-3.5 w-3.5" />
              {t("Alertas de risco")}
            </h3>
            <ul className="space-y-1 text-sm">
              {(lead.alertas ?? []).map((a) => (
                <li key={a.tipo} className="flex items-start gap-2">
                  <span
                    aria-hidden
                    className={`mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full ${a.grave ? "bg-error" : "bg-warning"}`}
                  />
                  <span className={a.grave ? "text-error-fg" : "text-text"}>{a.texto}</span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {/* O score NÃO aparece na timeline: recálculo é telemetria e não emite
            atividade (silêncio para telemetria, pulso para mudança de estado).
            Sem esta linha, quem visse o número mudando no cabeçalho e nunca na
            timeline concluiria que a timeline está incompleta. */}
        {score?.at && (
          <p className="pt-2 text-[11px] text-text-muted">
            {t("Probabilidade recalculada automaticamente")} ·{" "}
            {new Date(score.at).toLocaleString(tagDoIdioma)}
          </p>
        )}

        <ConversaNoDossie conversa={lead.conversa} />

        <PropostasDoNegocio leadId={lead.id} active={open} />

        {/* ② timeline */}
        <section className="flex-1 py-3">
          <h3 className="mb-2 text-xs font-medium tracking-wide text-text-muted uppercase">
            {t("Linha do tempo")}
          </h3>
          <LeadTimeline
            itens={timeline.itens}
            chegouAoVivo={timeline.chegouAoVivo}
            isLoading={timeline.isLoading}
            isError={timeline.isError}
          />
        </section>

        {/* ③ campos, por último */}
        <div ref={campos} className="border-t border-border pt-3">
          <h3 className="mb-2 text-xs font-medium tracking-wide text-text-muted uppercase">
            {t("Dados do negócio")}
          </h3>
          <LeadFieldsForm lead={lead} pipelineId={pipelineId} fieldDefs={fieldDefs} />
        </div>
      </SheetContent>
    </Sheet>
  );
}
