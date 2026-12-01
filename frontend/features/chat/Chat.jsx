import { Heading, Section } from "../../components/ui";

export default function Chat(section) {
  return (
    <Section {...section} title="Чат" sidebar={<p className="kicker">Диалоги</p>}>
      <Heading title="Чат по документам" />
      <p id="chat-status" className="empty">
        Сервис ответов по документам не подключён.
      </p>
      <div className="messagebar">
        <label htmlFor="chat-prompt" className="meta">
          Вопрос к модели
        </label>
        <textarea id="chat-prompt" disabled aria-describedby="chat-status" />
        <div className="row">
          <label className="ctrl meta">
            Источники{" "}
            <select disabled aria-describedby="chat-status">
              <option>Нет проиндексированных документов</option>
            </select>
          </label>
          <button className="cta" type="button" disabled aria-describedby="chat-status">
            Отправить
          </button>
        </div>
      </div>
    </Section>
  );
}
