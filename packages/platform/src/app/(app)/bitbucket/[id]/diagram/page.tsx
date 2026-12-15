import { HostDiagramPage } from "@/components/host-pages";

export const dynamic = "force-dynamic";

export default function Page(props: { params: Promise<{ id: string }>; searchParams: Promise<{ module?: string; from?: string; to?: string }> }) {
  return <HostDiagramPage host="bitbucket" {...props} />;
}
