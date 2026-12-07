import Link from "next/link";

import { formatCents } from "@/lib/money";
import type {
  GrupoForaDosMeses,
  NegocioPrevisto,
  PrevisaoDeReceita as Previsao,
} from "@/lib/empresas/previsao-de-receita";

const MESES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

function rotuloDoMes(mes: string): string {
  const [a = "", m = "1"] = mes.split("-");
  return `${MESES[Number(m) - 1] ?? m}/${a.slice(2)}`;
}

function brl(cents: number): string {
  return formatCents(cents, "BRL");
}

function dataBr(dia: string): string {
  const [a, m, d] = dia.split("-");
  return `${d}/${m}/${a}`;
}

function ListaDoGrupo({ negocios, mostrarData = true }: { negocios: NegocioPrevisto[]; mostrarData?: boolean }) {
  return (
    <ul className="mt-2 divide-y divide-slate-100 text-sm">
      {negocios.map((n) => (
        <li key={n.id} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 py-1.5">
          <Link href={`/app/kanban?lead=${n.id}`} className="min-w-0 truncate text-slate-800 hover:underline">
            {n.title}
          </Link>
          <span className="text-xs text-slate-500 tabular-nums">
            {n.etapa} · {n.chance}%
            {mostrarData && n.data ? ` · ${dataBr(n.data)}${n.estimada ? " (estimada)" : ""}` : ""}
            {" · "}
            <span className="font-semibold text-slate-800">{brl(n.ponderadoCents)}</span> de {brl(n.mensalCents)}
          </span>
        </li>
      ))}
    </ul>
  );
}

function Grupo({
  titulo,
  explicacao,
  grupo,
  mostrarData,
}: {
  titulo: string;
  explicacao: string;
  grupo: GrupoForaDosMeses;
  mostrarData?: boolean;
}) {
  if (grupo.qtd === 0) return null;
  return (
    <details className="rounded-xl border border-slate-200 bg-white p-4">
      <summary className="cursor-pointer text-sm">
        <span className="font-semibold text-slate-900">{titulo}</span>{" "}
        <span className="text-slate-500">
          · {grupo.qtd} negócio(s) · {brl(grupo.ponderadoCents)} ponderado de {brl(grupo.totalCents)} / mês
        </span>
        <span className="mt-0.5 block text-xs text-slate-500">{explicacao}</span>
      </summary>
      <ListaDoGrupo negocios={grupo.negocios} mostrarData={mostrarData} />
    </details>
  );
}

/**
 * Previsão de receita por mês: barra clara = mensalidade em aberto prevista para
 * o mês; barra escura dentro dela = a mesma, ponderada pela chance da etapa. Um
 * eixo só (R$/mês). A tabela logo abaixo é a versão em texto do gráfico.
 */
export function PrevisaoDeReceita({ previsao, funilId }: { previsao: Previsao; funilId: string }) {
  const { meses, depois, vencidos, semData, estimados } = previsao;
  const maior = Math.max(1, ...meses.map((m) => m.totalCents));
  const totalPonderado = meses.reduce((t, m) => t + m.ponderadoCents, 0);
  const atual = meses[0];
  const ultimo = meses[meses.length - 1];
  if (!atual || !ultimo) return null;
  const semNada = meses.every((m) => m.negocios.length === 0) && depois.qtd + vencidos.qtd + semData.qtd === 0;

  return (
    <section aria-label="Previsão de receita" className="space-y-4" data-testid="painel-previsao">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="text-lg font-bold text-slate-900">Previsão de receita</h2>
          <p className="text-sm text-slate-500">
            Mensalidade que deve fechar em cada mês, pela data prevista de cada negócio e pela chance da etapa. Não usa o
            período do filtro: olha para frente a partir de hoje.
          </p>
        </div>
        <Link href={`/app/pipelines/${funilId}`} className="text-sm font-semibold text-violet-700 hover:underline">
          Ajustar datas no funil
        </Link>
      </div>

      {semNada ? (
        <p className="rounded-2xl border border-slate-200 bg-white p-5 text-sm text-slate-500 shadow-sm">
          Nenhum negócio aberto neste funil.
        </p>
      ) : (
        <div className="grid gap-5 xl:grid-cols-[1.4fr_1fr]">
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p className="text-sm text-slate-600">
                Próximos {meses.length} meses:{" "}
                <span className="font-bold text-slate-900 tabular-nums">{brl(totalPonderado)} / mês</span> ponderado
              </p>
              <div className="flex items-center gap-3 text-xs text-slate-600" aria-hidden>
                <span className="flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-sm bg-violet-600" /> Ponderado
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-sm bg-violet-200" /> Em aberto
                </span>
              </div>
            </div>
            <div
              className="mt-4 grid h-44 items-end gap-3 border-b border-slate-200"
              role="img"
              aria-label={`Previsão ponderada por mês: ${meses
                .map((m) => `${rotuloDoMes(m.mes)} ${brl(m.ponderadoCents)}`)
                .join(", ")}`}
              style={{ gridTemplateColumns: `repeat(${meses.length}, minmax(0, 1fr))` }}
            >
              {meses.map((m) => (
                <div
                  key={m.mes}
                  className="group relative flex h-full items-end justify-center"
                  title={`${rotuloDoMes(m.mes)}: ${brl(m.ponderadoCents)} ponderado de ${brl(m.totalCents)} em aberto · ${m.negocios.length} negócio(s)`}
                >
                  <div
                    className="relative w-full max-w-12 rounded-t-[4px] bg-violet-200 transition-colors group-hover:bg-violet-300"
                    style={{ height: `${(m.totalCents / maior) * 100}%` }}
                  >
                    <div
                      className="absolute inset-x-0 bottom-0 rounded-t-[4px] bg-violet-600"
                      style={{ height: m.totalCents ? `${(m.ponderadoCents / m.totalCents) * 100}%` : 0 }}
                    />
                  </div>
                </div>
              ))}
            </div>
            <div
              className="mt-1.5 grid gap-3 text-center text-xs text-slate-500"
              style={{ gridTemplateColumns: `repeat(${meses.length}, minmax(0, 1fr))` }}
            >
              {meses.map((m) => (
                <span key={m.mes}>{rotuloDoMes(m.mes)}</span>
              ))}
            </div>
            {estimados > 0 ? (
              <p className="mt-4 rounded-lg bg-amber-50 p-3 text-xs text-amber-900">
                {estimados} negócio(s) sem “Fechamento previsto” estão com data estimada pelos prazos das etapas.
                Preencha a data no card para a previsão ficar precisa.
              </p>
            ) : null}
          </div>

          <div className="space-y-3">
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <p className="text-xs font-semibold tracking-wide text-slate-500 uppercase">
                {rotuloDoMes(atual.mes)} · mês atual
              </p>
              <p className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
                {brl(atual.ganhoCents + atual.ponderadoCents)} / mês
              </p>
              <p className="mt-1 text-sm text-slate-600">
                {brl(atual.ganhoCents)} já ganhos ({atual.ganhos}) + {brl(atual.ponderadoCents)} ponderado ainda em
                aberto ({atual.negocios.length})
              </p>
            </div>
            <Grupo
              titulo="Data prevista vencida"
              explicacao="A data informada já passou e o negócio segue aberto: precisa de data nova."
              grupo={vencidos}
            />
            <Grupo
              titulo="Depois do período"
              explicacao={`Previstos para depois de ${rotuloDoMes(ultimo.mes)}.`}
              grupo={depois}
            />
            <Grupo
              titulo="Sem data"
              explicacao="Sem data informada e sem prazo nas etapas para estimar."
              grupo={semData}
              mostrarData={false}
            />
          </div>
        </div>
      )}

      {!semNada ? (
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <table className="w-full text-sm">
            <caption className="sr-only">Previsão de receita por mês</caption>
            <thead className="bg-slate-50 text-left text-xs text-slate-500">
              <tr>
                <th className="px-4 py-2.5 font-semibold">Mês</th>
                <th className="px-4 py-2.5 text-right font-semibold">Negócios</th>
                <th className="px-4 py-2.5 text-right font-semibold">Em aberto / mês</th>
                <th className="px-4 py-2.5 text-right font-semibold">Ponderado / mês</th>
                <th className="px-4 py-2.5 text-right font-semibold">Único ponderado</th>
                <th className="px-4 py-2.5 text-right font-semibold">Já ganho / mês</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {meses.map((m) => (
                <tr key={m.mes} className="align-top">
                  <td className="px-4 py-2.5">
                    {m.negocios.length > 0 ? (
                      <details>
                        <summary className="cursor-pointer font-medium text-slate-900">{rotuloDoMes(m.mes)}</summary>
                        <ListaDoGrupo negocios={m.negocios} />
                      </details>
                    ) : (
                      <span className="font-medium text-slate-900">{rotuloDoMes(m.mes)}</span>
                    )}
                  </td>
                  <td className="px-4 py-2.5 text-right tabular-nums text-slate-700">{m.negocios.length}</td>
                  <td className="px-4 py-2.5 text-right tabular-nums text-slate-700">{brl(m.totalCents)}</td>
                  <td className="px-4 py-2.5 text-right font-semibold tabular-nums text-slate-900">
                    {brl(m.ponderadoCents)}
                  </td>
                  <td className="px-4 py-2.5 text-right tabular-nums text-slate-700">{brl(m.unicoPonderadoCents)}</td>
                  <td className="px-4 py-2.5 text-right tabular-nums text-slate-700">
                    {m.ganhos > 0 ? brl(m.ganhoCents) : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  );
}
