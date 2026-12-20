import Layout from "@/components/Layout";
import AiAgentPanel from "@/components/ai/AiAgentPanel";

/** صفحة المساعد الذكي (AI-01): المحادثة نفسها التي في الرئيسية بمساحة أكبر */
export default function AIAssistant() {
  return (
    <Layout subMenu={null}>
      <AiAgentPanel variant="page" />
    </Layout>
  );
}
