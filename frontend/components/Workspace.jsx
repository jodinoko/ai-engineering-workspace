"use client";

import { useEffect, useRef, useState } from "react";
import { BookOpen, Folders, MessagesSquare, Settings2 } from "lucide-react";
import Chat, { allKnowledge } from "../features/chat/Chat";
import useDocumentChat from "../features/chat/useDocumentChat";
import Knowledge from "../features/knowledge/Knowledge";
import { IndexProgress, useIndexJobs } from "../features/knowledge/IndexProgress";
import Projects from "../features/projects/Projects";
import ReviewSettings from "../features/settings/ReviewSettings";
import Settings from "../features/settings/ModelSettings";
import { Button } from "./ui";

const sections = [
  ["git", "Проекты", Folders],
  ["docs", "База знаний", BookOpen],
  ["chat", "Чат", MessagesSquare],
];

export default function Workspace() {
  const [page, setPage] = useState("git"),
    [menu, setMenu] = useState(false);
  const [profile, setProfile] = useState(false),
    [settings, setSettings] = useState(false);
  const [status, setStatus] = useState("");
  const [modelRevision, setModelRevision] = useState(0);
  const [chatScope, setChatScope] = useState(allKnowledge);
  const [panelScope, setPanelScope] = useState(null);
  const chat = useDocumentChat(page === "chat" ? chatScope : page === "docs" ? panelScope : null);
  const [viewRestored, setViewRestored] = useState(false);
  const selectedChat = chat.currentId(chatScope);
  const selectChat = chat.select;
  useEffect(() => {
    try {
      const last = JSON.parse(sessionStorage.getItem("workspace.chatView"));
      if (last?.id && last.scope?.id) {
        selectChat(last.scope, last.id);
        setChatScope(last.scope);
        setPage("chat");
      }
    } catch {
      // The conversations themselves are available from the server.
    }
    setViewRestored(true);
  }, [selectChat]);
  useEffect(() => {
    if (!viewRestored) return;
    try {
      if (page === "chat" && selectedChat) {
        sessionStorage.setItem("workspace.chatView", JSON.stringify({ id: selectedChat, scope: chatScope }));
      } else {
        sessionStorage.removeItem("workspace.chatView");
      }
    } catch {
      // Storage can be disabled for the browser tab.
    }
  }, [viewRestored, page, selectedChat, chatScope]);
  const indexing = useIndexJobs();
  const avatar = useRef(null),
    profileMenu = useRef(null);
  useEffect(() => {
    if (!profile) return;
    const outside = (e) => {
      if (!profileMenu.current?.contains(e.target)) setProfile(false);
    };
    const escape = (e) => {
      if (e.key === "Escape") {
        setProfile(false);
        avatar.current?.focus();
      }
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [profile]);
  function navigate(p) {
    if (p === "chat" && page === "docs" && panelScope) setChatScope(panelScope);
    setPage(p);
    setMenu(false);
    setProfile(false);
  }
  function ask(scope) {
    setPanelScope(scope);
    setChatScope(scope);
  }
  function closeSettings() {
    setSettings(false);
    avatar.current?.focus();
  }
  function settingsSaved() {
    setStatus("Настройки моделей сохранены.");
    setModelRevision((n) => n + 1);
    closeSettings();
  }
  const section = { menu, setMenu };
  return (
    <div
      id="eng-workbench"
      onClick={() => {
        if (status) setStatus("");
      }}
    >
      <div className="frame">
        <nav className="rail" aria-label="Разделы рабочего пространства">
          <div className="logo" aria-label="AI Engineering Workspace">
            /w
          </div>
          {sections.map(([id, label, Icon]) => (
            <Button
              key={id}
              className="railbtn"
              icon={Icon}
              aria-current={page === id ? "page" : undefined}
              onClick={() => navigate(id)}
            >
              {label}
            </Button>
          ))}
          <div className="profilewrap" ref={profileMenu}>
            <button
              type="button"
              className="avatar"
              ref={avatar}
              aria-label="Меню профиля"
              aria-expanded={profile}
              onClick={() => setProfile(!profile)}
            >
              Ю
            </button>
            {profile && (
              <div className="pop">
                <Button
                  className="contextbtn"
                  icon={Settings2}
                  onClick={() => {
                    setProfile(false);
                    setSettings("models");
                  }}
                >
                  Настройки моделей
                </Button>
                <Button className="contextbtn" icon={BookOpen} onClick={() => {
                  setProfile(false);
                  setSettings("guidelines");
                }}>Гайдлайны ревью</Button>
              </div>
            )}
          </div>
        </nav>
        <Projects {...section} active={page === "git"} modelRevision={modelRevision} />
        <Knowledge {...section} active={page === "docs"} indexing={indexing} modelRevision={modelRevision} panelScope={panelScope} onAsk={ask}
          chat={chat} onExpand={() => navigate("chat")} onClosePanel={() => setPanelScope(null)} />
        <Chat {...section} active={page === "chat"} scope={chatScope} onSelect={setChatScope}
          chat={chat} onBack={panelScope?.id === chatScope.id ? () => navigate("docs") : null} />
        {settings === "models" && <Settings onSaved={settingsSaved} onClose={closeSettings} />}
        {settings === "guidelines" && <ReviewSettings onClose={closeSettings} onSaved={() => {
          setStatus("Общие гайдлайны ревью сохранены.");
          closeSettings();
        }} />}
        {status && (
          <div className="settings-status notice" role="status">
            {status}
          </div>
        )}
      </div>
      <IndexProgress {...indexing} />
    </div>
  );
}
