import { notFound, redirect } from "next/navigation";
import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { createClient } from "@/lib/supabase/server";
import { PipelinePageClient } from "./_client";

export const dynamic = "force-dynamic";

export default async function PipelinePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/app");

  const { id } = await params;
  const supabase = await createClient();
  // Mesma razão da Agenda: a RLS é piso, não escopo. Sem este filtro o funil de
  // OUTRA organização do mesmo usuário abre, e o quadro monta com as etapas de
  // um lugar e o cabeçalho de outro.
  const { data: pipeline } = await supabase
    .from("crm_pipelines")
    .select("id, name, vocabulary")
    .eq("organization_id", activeOrg.orgId)
    .eq("id", id)
    .maybeSingle();
  if (!pipeline) notFound();
  // Os funis da organização, para o seletor do topo trocar de quadro sem passar
  // pela lista. Principal primeiro, depois na ordem configurada.
  const { data: funis } = await supabase
    .from("crm_pipelines")
    .select("id, name, is_default")
    .eq("organization_id", activeOrg.orgId)
    .eq("is_archived", false)
    .order("position");
  const lista = ((funis ?? []) as { id: string; name: string; is_default: boolean }[]).sort(
    (a, b) => Number(b.is_default) - Number(a.is_default),
  );
  return <PipelinePageClient pipelineId={id} initialName={pipeline.name} funis={lista} />;
}
