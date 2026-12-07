"use client";

import Link from "next/link";

import { useT } from "@/hooks/i18n/useT";
import { usePermission } from "@/hooks/auth/AuthProvider";
import { useAssignableMembers } from "@/hooks/inbox/useAssignableMembers";
import { useAssignableAgents } from "@/hooks/kanban/useAssignableAgents";
import { useEditLead } from "@/hooks/kanban/useUpdateLead";
import type { Lead } from "@/lib/types/leads";
import { SeletorDeEmpresa } from "./SeletorDeEmpresa";

interface Props {
  lead: Lead;
  pipelineId: string;
  /** Nome do dono humano atual, para quando ele não está entre os atribuíveis. */
  nomeDoDono: string | null;
}

/**
 * O "de quem é" do negócio, no topo do dossiê: o RESPONSÁVEL e a EMPRESA
 * (ficha do cliente). Os dois mudam aqui mesmo, sem abrir menu nem diálogo —
 * antes, trocar o responsável só existia no menu "…" do card, que só aparece
 * ao passar o mouse, e a empresa não tinha lugar nenhum.
 *
 * Grava pelo MESMO `PATCH /api/v1/leads/[id]` do resto do dossiê, então a
 * troca entra na linha do tempo e na auditoria como qualquer edição.
 */
export function ResponsavelEEmpresa({ lead, pipelineId, nomeDoDono }: Props) {
  const t = useT();
  // Mesmo gate do menu do card: escrita no funil é agent+.
  const podeEditar = usePermission("pipeline.move_card");
  const { data: membros } = useAssignableMembers(podeEditar);
  const { data: agentes } = useAssignableAgents(podeEditar);
  const editar = useEditLead(pipelineId);

  const valorGravado = lead.owner_agent_id
    ? `agente:${lead.owner_agent_id}`
    : lead.owner_user_id
      ? `pessoa:${lead.owner_user_id}`
      : "";
  // A caixa segue a escolha enquanto ela grava, em vez de voltar ao valor antigo.
  const patchPendente = editar.isPending ? editar.variables?.patch : undefined;
  const valorAtual =
    patchPendente && ("owner_user_id" in patchPendente || "owner_agent_id" in patchPendente)
      ? patchPendente.owner_agent_id
        ? `agente:${patchPendente.owner_agent_id}`
        : patchPendente.owner_user_id
          ? `pessoa:${patchPendente.owner_user_id}`
          : ""
      : valorGravado;
  const donoForaDaLista =
    lead.owner_user_id && !(membros ?? []).some((m) => m.user_id === lead.owner_user_id);

  function trocarResponsavel(valor: string) {
    if (valor === valorAtual) return;
    const [tipo, id] = valor.split(":");
    const patch =
      tipo === "agente"
        ? { owner_agent_id: id }
        : tipo === "pessoa"
          ? { owner_user_id: id }
          : lead.owner_agent_id
            ? { owner_agent_id: null }
            : { owner_user_id: null };
    editar.mutate({ leadId: lead.id, patch });
  }

  const empresaGravada =
    lead.account ?? (lead.account_id ? { id: lead.account_id, name: t("Empresa vinculada") } : null);
  // Enquanto a troca grava, mostra a escolha já feita: sem isto o campo voltava
  // vazio por alguns segundos e parecia que a escolha tinha se perdido.
  const derivadosPendentes = editar.isPending ? editar.variables?.derivados : undefined;
  const empresa =
    derivadosPendentes && "account" in derivadosPendentes ? (derivadosPendentes.account ?? null) : empresaGravada;

  return (
    <div className="grid gap-3 border-b border-border py-3" data-testid="responsavel-e-empresa">
      <div className="space-y-2">
        <label htmlFor="responsavel-do-negocio" className="block text-sm font-medium leading-none">
          {t("Responsável")}
        </label>
        {podeEditar ? (
          <select
            id="responsavel-do-negocio"
            value={valorAtual}
            disabled={editar.isPending}
            onChange={(e) => trocarResponsavel(e.target.value)}
            className="h-9 w-full rounded-md border border-border bg-surface px-2 text-sm"
          >
            <option value="">{t("Sem responsável")}</option>
            {donoForaDaLista ? (
              <option value={valorAtual}>{nomeDoDono ?? t("Responsável")}</option>
            ) : null}
            {(membros ?? []).map((m) => (
              <option key={m.user_id} value={`pessoa:${m.user_id}`}>
                {m.full_name ?? t("Sem nome")}
              </option>
            ))}
            {(agentes ?? []).length > 0 ? (
              <optgroup label={t("Agentes de IA")}>
                {(agentes ?? []).map((a) => (
                  <option key={a.agent_id} value={`agente:${a.agent_id}`}>
                    {a.name}
                  </option>
                ))}
              </optgroup>
            ) : null}
          </select>
        ) : (
          <p className="text-sm text-text">{nomeDoDono ?? t("Sem responsável")}</p>
        )}
      </div>

      {podeEditar ? (
        <SeletorDeEmpresa
          escolhida={empresa}
          disabled={editar.isPending}
          comLinkDaFicha
          onEscolher={(nova) =>
            editar.mutate({
              leadId: lead.id,
              patch: { account_id: nova?.id ?? null },
              derivados: { account: nova },
            })
          }
        />
      ) : (
        <div className="space-y-1">
          <p className="text-sm font-medium leading-none">{t("Empresa (cliente)")}</p>
          {empresa ? (
            <Link href={`/app/empresas/${empresa.id}`} className="text-sm text-text hover:underline">
              {empresa.name}
            </Link>
          ) : (
            <p className="text-sm text-text-muted">{t("Sem empresa")}</p>
          )}
        </div>
      )}
    </div>
  );
}
