import { HostDriftPage } from "@/components/host-pages";

export const dynamic = "force-dynamic";

export default function Page(props: { params: Promise<{ id: string }> }) {
  return <HostDriftPage host="bitbucket" {...props} />;
}
