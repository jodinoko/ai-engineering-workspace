import { useEffect, useRef } from "react";
import { PanelLeft, X } from "lucide-react";

export function Button({ icon: Icon, children, className = "btn", ...props }) {
  return (
    <button type="button" className={className} {...props}>
      {Icon && <Icon aria-hidden="true" />}
      {children}
    </button>
  );
}

export function Badge({ children, color = "" }) {
  return <span className={`pill ${color}`}>{children}</span>;
}

export function Heading({ title, detail, actions }) {
  return (
    <div className="heading">
      <div>
        <h2>{title}</h2>
        {detail && <div className="subtitle">{detail}</div>}
      </div>
      {actions}
    </div>
  );
}

export function Section({ active, title, crumb, sidebar, menu, setMenu, children, notice, barAction }) {
  return (
    <>
      <aside hidden={!active} className={`context ${menu ? "open" : ""}`} aria-label={`Навигация · ${title}`}>
        {sidebar}
      </aside>
      <main hidden={!active} className="main">
        <div className={barAction ? "bar with-action" : "bar"}>
          <Button icon={PanelLeft} aria-expanded={menu} onClick={() => setMenu(!menu)}>
            Обзор
          </Button>
          <span>
            Workspace  /  {title}
            {crumb && `  /  ${crumb}`}
          </span>
          {barAction}
        </div>
        <div className="body">{children}</div>
        <div className="notice" role="status">
          {notice}
        </div>
      </main>
    </>
  );
}

export function Dialog({ title, onClose, children }) {
  const ref = useRef(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      className="overlay"
      ref={ref}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="dialog">
        <div className="row">
          <h3>{title}</h3>
          <Button icon={X} className="close" aria-label="Закрыть" onClick={onClose} />
        </div>
        {children}
      </div>
    </dialog>
  );
}

export function FormActions({ onClose, children, disabled = false }) {
  return (
    <div className="actions">
      <Button onClick={onClose}>Отмена</Button>
      <button className="cta" type="submit" disabled={disabled}>
        {children}
      </button>
    </div>
  );
}
