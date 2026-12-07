"use client";

import * as React from "react";

import { COMO_CONHECEU, ROTULO_DE_COMO_CONHECEU, ROTULO_DO_TAMANHO, TAMANHOS_DO_TIME, UFS } from "@/lib/empresas/captacao";
import { MODULOS_DO_LEGALE } from "@/lib/schemas/empresas";

/**
 * O formulário público do site (e o do agendamento online). Sem login, sem
 * dependência do app: só HTML de formulário, para funcionar também dentro de
 * um iframe no site.
 */

const campo =
  "w-full rounded-md border border-border bg-surface px-3 py-2 text-sm text-text outline-hidden focus:border-primary";
const rotulo = "mb-1 block text-xs font-medium text-text-muted";

interface Horarios {
  tipo: { name: string; duration_minutes: number; description: string | null };
  fuso: string;
  horarios: string[];
  aviso: string | null;
}

function utmDaUrl(): Record<string, string> {
  if (typeof window === "undefined") return {};
  const p = new URLSearchParams(window.location.search);
  const utm: Record<string, string> = {};
  for (const k of ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content"]) {
    const v = p.get(k);
    if (v) utm[k] = v.slice(0, 300);
  }
  return utm;
}

export function FormularioDoSite({
  token,
  modo,
  nomeDaOrganizacao,
}: {
  token: string;
  modo: "formulario" | "agendamento";
  nomeDaOrganizacao: string;
}) {
  const [enviando, setEnviando] = React.useState(false);
  const [erro, setErro] = React.useState<string | null>(null);
  const [pronto, setPronto] = React.useState<string | null>(null);
  const [comoConheceu, setComoConheceu] = React.useState("");
  const [agenda, setAgenda] = React.useState<Horarios | null>(null);
  const [carregandoAgenda, setCarregandoAgenda] = React.useState(modo === "agendamento");
  const [dia, setDia] = React.useState<string | null>(null);
  const [horario, setHorario] = React.useState<string | null>(null);

  const buscarAgenda = React.useCallback(async (): Promise<Horarios | null> => {
    const r = await fetch(`/api/v1/publico/agendar/${token}`);
    const j = (await r.json().catch(() => null)) as { data?: Horarios } | null;
    return j?.data ?? null;
  }, [token]);

  // Recarrega depois de um conflito (horário ocupado por outra pessoa).
  const carregarAgenda = React.useCallback(() => {
    setCarregandoAgenda(true);
    buscarAgenda()
      .then(setAgenda)
      .catch(() => setAgenda(null))
      .finally(() => setCarregandoAgenda(false));
  }, [buscarAgenda]);

  React.useEffect(() => {
    if (modo !== "agendamento") return;
    let vivo = true;
    buscarAgenda()
      .then((dados) => vivo && setAgenda(dados))
      .catch(() => vivo && setAgenda(null))
      .finally(() => vivo && setCarregandoAgenda(false));
    return () => {
      vivo = false;
    };
  }, [modo, buscarAgenda]);

  const fuso = agenda?.fuso ?? "America/Sao_Paulo";
  const diaDe = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: fuso });
  const dias = React.useMemo(() => {
    const mapa = new Map<string, string[]>();
    for (const h of agenda?.horarios ?? []) mapa.set(diaDe(h), [...(mapa.get(diaDe(h)) ?? []), h]);
    return [...mapa.entries()];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agenda]);
  const diaAtivo = dia ?? dias[0]?.[0] ?? null;

  async function enviar(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setErro(null);
    if (modo === "agendamento" && !horario) {
      setErro("Escolha um horário.");
      return;
    }
    const form = new FormData(e.currentTarget);
    const texto = (k: string) => {
      const v = form.get(k);
      return typeof v === "string" && v.trim() ? v.trim() : null;
    };
    const corpo = {
      name: texto("name"),
      email: texto("email"),
      phone: texto("phone"),
      company_name: texto("company_name"),
      client_kind: texto("client_kind"),
      team_size: texto("team_size"),
      state: texto("state"),
      city: texto("city"),
      modules: form.getAll("modules").filter((m): m is string => typeof m === "string"),
      how_found: texto("how_found"),
      referral_name: texto("referral_name"),
      message: texto("message"),
      site_url: texto("site_url"),
      utm: utmDaUrl(),
      ...(modo === "agendamento" ? { starts_at: horario } : {}),
    };
    setEnviando(true);
    try {
      const url = modo === "agendamento" ? `/api/v1/publico/agendar/${token}` : `/api/v1/publico/formulario/${token}`;
      const r = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(corpo),
      });
      const j = (await r.json().catch(() => null)) as { data?: { inicio?: string }; error?: { message?: string } } | null;
      if (!r.ok) {
        setErro(j?.error?.message ?? "Não foi possível enviar. Tente de novo.");
        if (r.status === 409) {
          setHorario(null);
          carregarAgenda();
        }
        return;
      }
      setPronto(
        modo === "agendamento" && j?.data?.inicio
          ? `Apresentação agendada para ${new Date(j.data.inicio).toLocaleString("pt-BR", {
              timeZone: fuso,
              weekday: "long",
              day: "2-digit",
              month: "long",
              hour: "2-digit",
              minute: "2-digit",
            })}. Nossa equipe envia o convite com o link da reunião para o seu e-mail.`
          : "Recebemos seu contato. Nossa equipe comercial vai falar com você em breve.",
      );
    } catch {
      setErro("Sem conexão. Tente de novo.");
    } finally {
      setEnviando(false);
    }
  }

  if (pronto) {
    return (
      <div className="rounded-xl border border-border bg-surface p-8 text-center" data-testid="formulario-enviado">
        <p className="text-lg font-semibold text-text">Obrigado!</p>
        <p className="mt-2 text-sm text-text-muted">{pronto}</p>
      </div>
    );
  }

  return (
    <form onSubmit={enviar} className="flex flex-col gap-5" data-testid={`formulario-${modo}`}>
      {modo === "agendamento" ? (
        <section className="rounded-xl border border-border bg-surface p-5">
          <h2 className="font-medium text-text">1. Escolha o horário</h2>
          {agenda ? (
            <p className="mt-1 text-xs text-text-muted">
              {agenda.tipo.name} · {agenda.tipo.duration_minutes} minutos · horário de Brasília
            </p>
          ) : null}
          {carregandoAgenda ? (
            <p className="mt-4 text-sm text-text-muted">Carregando horários…</p>
          ) : dias.length === 0 ? (
            <p className="mt-4 text-sm text-text-muted">
              {agenda?.aviso ?? "Sem horários disponíveis nos próximos dias."} Use o formulário de contato e retornamos
              para combinar.
            </p>
          ) : (
            <>
              <div className="mt-4 flex gap-2 overflow-x-auto pb-1">
                {dias.map(([d, lista]) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => {
                      setDia(d);
                      setHorario(null);
                    }}
                    className={`shrink-0 rounded-md border px-3 py-2 text-left text-xs ${d === diaAtivo ? "border-primary bg-primary text-primary-foreground" : "border-border text-text"}`}
                  >
                    <span className="block font-medium capitalize">
                      {new Date(lista[0]!).toLocaleDateString("pt-BR", { timeZone: fuso, weekday: "short" })}
                    </span>
                    {new Date(lista[0]!).toLocaleDateString("pt-BR", { timeZone: fuso, day: "2-digit", month: "2-digit" })}
                  </button>
                ))}
              </div>
              <div className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-5">
                {(dias.find(([d]) => d === diaAtivo)?.[1] ?? []).map((h) => (
                  <button
                    key={h}
                    type="button"
                    onClick={() => setHorario(h)}
                    data-testid="horario-livre"
                    className={`rounded-md border px-2 py-2 text-sm tabular-nums ${h === horario ? "border-primary bg-primary text-primary-foreground" : "border-border text-text hover:border-primary"}`}
                  >
                    {new Date(h).toLocaleTimeString("pt-BR", { timeZone: fuso, hour: "2-digit", minute: "2-digit" })}
                  </button>
                ))}
              </div>
            </>
          )}
        </section>
      ) : null}

      <section className="rounded-xl border border-border bg-surface p-5">
        {modo === "agendamento" ? <h2 className="mb-4 font-medium text-text">2. Seus dados</h2> : null}
        <div className="grid gap-4 sm:grid-cols-2">
          <label>
            <span className={rotulo}>Nome *</span>
            <input name="name" required minLength={2} maxLength={200} className={campo} autoComplete="name" />
          </label>
          <label>
            <span className={rotulo}>E-mail *</span>
            <input name="email" type="email" required maxLength={200} className={campo} autoComplete="email" />
          </label>
          <label>
            <span className={rotulo}>Telefone / WhatsApp</span>
            <input name="phone" type="tel" maxLength={40} className={campo} autoComplete="tel" />
          </label>
          <label>
            <span className={rotulo}>Escritório ou empresa *</span>
            <input name="company_name" required minLength={2} maxLength={200} className={campo} autoComplete="organization" />
          </label>
          <label>
            <span className={rotulo}>Tipo</span>
            <select name="client_kind" className={campo} defaultValue="">
              <option value="">Selecione</option>
              <option value="escritorio">Escritório de advocacia</option>
              <option value="departamento_juridico">Departamento jurídico de empresa</option>
            </select>
          </label>
          <label>
            <span className={rotulo}>Tamanho do time jurídico</span>
            <select name="team_size" className={campo} defaultValue="">
              <option value="">Selecione</option>
              {TAMANHOS_DO_TIME.map((t) => (
                <option key={t} value={t}>
                  {ROTULO_DO_TAMANHO[t]}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span className={rotulo}>Estado</span>
            <select name="state" className={campo} defaultValue="">
              <option value="">Selecione</option>
              {UFS.map((uf) => (
                <option key={uf} value={uf}>
                  {uf}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span className={rotulo}>Cidade</span>
            <input name="city" maxLength={120} className={campo} autoComplete="address-level2" />
          </label>
        </div>

        <fieldset className="mt-4">
          <legend className={rotulo}>O que você quer conhecer?</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {MODULOS_DO_LEGALE.map((m) => (
              <label key={m.codigo} className="flex items-center gap-2 text-sm text-text">
                <input type="checkbox" name="modules" value={m.codigo} className="accent-[var(--primary)]" />
                {m.nome}
              </label>
            ))}
          </div>
        </fieldset>

        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <label>
            <span className={rotulo}>Como conheceu o Legale?</span>
            <select
              name="how_found"
              className={campo}
              value={comoConheceu}
              onChange={(e) => setComoConheceu(e.target.value)}
            >
              <option value="">Selecione</option>
              {COMO_CONHECEU.map((c) => (
                <option key={c} value={c}>
                  {ROTULO_DE_COMO_CONHECEU[c]}
                </option>
              ))}
            </select>
          </label>
          {comoConheceu === "indicacao" ? (
            <label>
              <span className={rotulo}>Quem indicou?</span>
              <input name="referral_name" maxLength={200} className={campo} />
            </label>
          ) : null}
        </div>

        <label className="mt-4 block">
          <span className={rotulo}>{modo === "agendamento" ? "Algo que devemos saber antes?" : "Mensagem"}</span>
          <textarea name="message" rows={3} maxLength={4000} className={campo} />
        </label>

        {/* Armadilha de robô: invisível para pessoas, preenchida por robôs. */}
        <div aria-hidden className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
          <label>
            Site
            <input name="site_url" tabIndex={-1} autoComplete="off" />
          </label>
        </div>
      </section>

      {erro ? (
        <p className="text-sm text-red-600 dark:text-red-400" role="alert">
          {erro}
        </p>
      ) : null}

      <button
        type="submit"
        disabled={enviando}
        className="rounded-md bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground disabled:opacity-50"
      >
        {enviando ? "Enviando…" : modo === "agendamento" ? "Confirmar agendamento" : "Enviar"}
      </button>
      <p className="text-center text-[11px] text-text-muted">
        Seus dados são usados só para {nomeDaOrganizacao || "nossa equipe"} entrar em contato com você.
      </p>
    </form>
  );
}
