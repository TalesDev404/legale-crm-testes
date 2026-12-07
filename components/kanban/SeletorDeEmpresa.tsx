"use client";

import { useEffect, useState } from "react";
import Link from "next/link";

import { useT } from "@/hooks/i18n/useT";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { apiClient } from "@/lib/api/client";
import { showApiError } from "@/components/feedback/ApiErrorToast";
import { ROTULO_DO_CICLO } from "@/lib/schemas/empresas";
import { X } from "@/lib/ui/icons";

export interface EmpresaEscolhida {
  id: string;
  name: string;
}

interface EmpresaDaBusca extends EmpresaEscolhida {
  legale_code: string | null;
  lifecycle: string | null;
}

/** Quantos resultados cabem sem a lista virar rolagem dentro do painel. */
const RESULTADOS_NA_TELA = 8;

interface Props {
  escolhida: EmpresaEscolhida | null;
  onEscolher: (empresa: EmpresaEscolhida | null) => void;
  /** Desliga busca e botões enquanto a escolha anterior ainda grava. */
  disabled?: boolean;
  /** Com o link "abrir ficha" ao lado do nome (no dossiê, não no "Novo lead"). */
  comLinkDaFicha?: boolean;
}

/**
 * Escolher a EMPRESA (ficha do cliente) de que o negócio trata.
 *
 * Mesma forma do `SeletorDeContato`: busca pelo nome ou código W no
 * `GET /api/v1/empresas?search=`, e quando a empresa ainda não existe, cadastra
 * só com o nome — o resto da ficha se completa depois, na tela de Empresas.
 */
export function SeletorDeEmpresa({ escolhida, onEscolher, disabled = false, comLinkDaFicha = false }: Props) {
  const t = useT();
  const [termo, setTermo] = useState("");
  const [busca, setBusca] = useState("");
  const [criando, setCriando] = useState(false);

  // Sem a espera, cada tecla vira uma consulta à API.
  useEffect(() => {
    const id = setTimeout(() => setBusca(termo.trim()), 250);
    return () => clearTimeout(id);
  }, [termo]);

  // Busca simples, sem cache compartilhada: o seletor aparece em diálogos que
  // nem sempre estão sob um QueryClientProvider (o "Novo lead" é testado assim).
  // O resultado guarda o termo que o produziu — resposta de busca velha que
  // chega depois da nova não pinta a lista.
  const [resultado, setResultado] = useState<{ termo: string; lista: EmpresaDaBusca[] }>({ termo: "", lista: [] });
  useEffect(() => {
    if (escolhida || !busca) return;
    let vivo = true;
    apiClient
      .get<{ data: EmpresaDaBusca[] }>(`/api/v1/empresas?search=${encodeURIComponent(busca)}`)
      .then((res) => {
        if (vivo) setResultado({ termo: busca, lista: (res?.data ?? []).slice(0, RESULTADOS_NA_TELA) });
      })
      .catch(() => {
        if (vivo) setResultado({ termo: busca, lista: [] });
      });
    return () => {
      vivo = false;
    };
  }, [busca, escolhida]);
  const buscando = busca !== "" && resultado.termo !== busca;
  const achados = busca !== "" && resultado.termo === busca ? resultado.lista : [];

  function escolher(empresa: EmpresaEscolhida) {
    onEscolher({ id: empresa.id, name: empresa.name });
    setTermo("");
    setBusca("");
  }

  async function cadastrar() {
    const nome = termo.trim();
    if (nome.length < 2) return;
    setCriando(true);
    try {
      const res = await apiClient.post<{ data: EmpresaEscolhida }>("/api/v1/empresas", { name: nome });
      if (res?.data?.id) escolher(res.data);
    } catch (erro) {
      showApiError(erro);
    } finally {
      setCriando(false);
    }
  }

  if (escolhida) {
    return (
      <div className="space-y-2" data-testid="empresa-do-negocio">
        <Label>{t("Empresa (cliente)")}</Label>
        <div className="flex items-center justify-between gap-2 rounded-md border px-3 py-2">
          <p className="min-w-0 truncate text-sm">{escolhida.name}</p>
          <div className="flex shrink-0 items-center gap-1">
            {comLinkDaFicha && (
              <Link
                href={`/app/empresas/${escolhida.id}`}
                className="text-xs text-text-muted underline-offset-2 hover:text-text hover:underline"
              >
                {t("Abrir ficha")}
              </Link>
            )}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={disabled}
              aria-label={t("Trocar empresa")}
              onClick={() => onEscolher(null)}
            >
              <X size={16} />
            </Button>
          </div>
        </div>
      </div>
    );
  }

  const podeCadastrar =
    termo.trim().length >= 2 &&
    busca === termo.trim() &&
    !buscando &&
    !achados.some((e) => e.name.toLowerCase() === termo.trim().toLowerCase());

  return (
    <div className="space-y-2" data-testid="empresa-do-negocio">
      <Label htmlFor="empresa-do-lead">{t("Empresa (cliente)")}</Label>
      <Input
        id="empresa-do-lead"
        placeholder={t("Procure pelo nome ou código W")}
        value={termo}
        disabled={disabled}
        onChange={(e) => setTermo(e.target.value)}
      />
      {achados.length > 0 && (
        <ul className="max-h-48 divide-y overflow-y-auto rounded-md border">
          {achados.map((e) => (
            <li key={e.id}>
              <button
                type="button"
                className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left hover:bg-muted"
                onClick={() => escolher(e)}
              >
                <span className="truncate text-sm">{e.name}</span>
                <span className="shrink-0 text-xs text-muted-foreground">
                  {[e.legale_code, e.lifecycle ? (ROTULO_DO_CICLO[e.lifecycle as keyof typeof ROTULO_DO_CICLO] ?? e.lifecycle) : null]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {busca !== "" && achados.length === 0 && !buscando && (
        <p className="text-xs text-muted-foreground">{t("Nenhuma empresa com esse nome.")}</p>
      )}
      {podeCadastrar && (
        <Button type="button" variant="outline" size="sm" disabled={criando || disabled} onClick={cadastrar}>
          {criando ? t("Cadastrando…") : `${t("Cadastrar empresa")} “${termo.trim()}”`}
        </Button>
      )}
    </div>
  );
}
