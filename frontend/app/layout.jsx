import "../styles/workspace.css";

export const metadata = { title: "AI Engineering Workspace" };

export default function Layout({ children }) {
  return (
    <html lang="ru">
      <body>{children}</body>
    </html>
  );
}
