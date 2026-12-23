import { useEffect, useRef } from 'react';
import { SUGGESTED_PROMPTS } from '../data/demoAssistant.js';
import { AssistantCore } from './AssistantCore.jsx';
import { TaskPlanCard } from './TaskPlanCard.jsx';

export function ChatArea({
  assistantName,
  messages,
  status,
  inputValue,
  reducedMotion,
  onInputChange,
  onSendMessage,
  onSelectPrompt,
  onApproveStep,
  onDenyStep,
}) {
  const messagesEndRef = useRef(null);
  const hasMessages = messages.length > 0;
  const isBusy = status === 'Thinking' || status === 'Responding';

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({
      behavior: reducedMotion ? 'auto' : 'smooth',
    });
  }, [messages, status, reducedMotion]);

  function handleKeyDown(event) {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      onSendMessage();
    }
  }

  function handleSubmit(event) {
    event.preventDefault();
    onSendMessage();
  }

  return (
    <main className="workspace">
      <div className={`workspace__stage ${hasMessages ? 'workspace__stage--active' : ''}`}>
        <AssistantCore
          status={status}
          compact={hasMessages}
          reducedMotion={reducedMotion}
        />

        {!hasMessages ? (
          <section className="welcome-panel" aria-label="Welcome">
            <h2 className="welcome-panel__title">Good afternoon. Ready when you are.</h2>
            <p className="welcome-panel__subtitle">
              {assistantName} plans and executes multi-step Windows workflows. Safe actions run
              directly when enabled, while overwriting or deleting files always requires your
              confirmation.
            </p>

            <div className="prompt-chips">
              {SUGGESTED_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  className="prompt-chip"
                  onClick={() => onSelectPrompt(prompt)}
                >
                  {prompt}
                </button>
              ))}
            </div>
          </section>
        ) : (
          <section className="messages-scroll" aria-label="Conversation">
            <div className="messages-list">
              {messages.map((message) => (
                <article
                  key={message.id}
                  className={`message message--${message.role}`}
                >
                  <div className="message__meta">
                    <span className="message__sender">
                      {message.role === 'user' ? 'You' : assistantName}
                    </span>
                    <span className="message__time">{message.timestamp}</span>
                  </div>
                  <div className="message__bubble">{message.content}</div>
                  {message.plan && (
                    <TaskPlanCard
                      messageId={message.id}
                      plan={message.plan}
                      onApproveStep={onApproveStep}
                      onDenyStep={onDenyStep}
                    />
                  )}
                </article>
              ))}

              {isBusy && (
                <article className="message message--assistant">
                  <div className="message__meta">
                    <span className="message__sender">{assistantName}</span>
                    <span className="message__time">{status}...</span>
                  </div>
                  <div className="message__bubble message__bubble--typing">
                    <span className="typing-dots" aria-label={`${assistantName} is ${status}`}>
                      <span />
                      <span />
                      <span />
                    </span>
                  </div>
                </article>
              )}

              <div ref={messagesEndRef} />
            </div>
          </section>
        )}
      </div>

      <form className="composer" onSubmit={handleSubmit}>
        <div className="composer__box">
          <textarea
            className="composer__input"
            rows={1}
            value={inputValue}
            onChange={(event) => onInputChange(event.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={`Give ${assistantName} a multi-step instruction... (e.g. "Open VS Code and write a Java program for factorial")`}
            aria-label="Message input"
          />
          <button
            type="submit"
            className="send-btn"
            disabled={!inputValue.trim() || isBusy}
            aria-label="Send message"
          >
            <span>Send</span>
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2">
              <path strokeLinecap="round" strokeLinejoin="round" d="M5 12h14M13 6l6 6-6 6" />
            </svg>
          </button>
        </div>
      </form>
    </main>
  );
}
