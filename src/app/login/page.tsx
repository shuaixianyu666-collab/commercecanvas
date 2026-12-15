import type { Metadata } from "next";
import { LoginForm } from "./login-form";

export const metadata: Metadata = {
  description: "登录商绘智界（CommerceCanvas）跨境选品与视觉创作工作台",
  title: "登录 · 商绘智界",
};

const LoginPage = () => <LoginForm />;

export default LoginPage;
