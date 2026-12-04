import type { Metadata } from "next";
import { CanvasApp } from "@/components/canvas-app";

export const metadata: Metadata = {
  description: "跨境电商选品与视觉创作工作台。本地交互原型，AgentArts 尚未接入。",
  title: "商绘智界 · CommerceCanvas",
};

const Page = () => <CanvasApp />;
export default Page;
