import { HostAgentsPage } from "@/components/host-pages";

export const dynamic = "force-dynamic";

export default function Page(props: { params: Promise<{ id: string }>; searchParams: Promise<{ agent?: string }> }) {
  return <HostAgentsPage host="bitbucket" {...props} />;
}
