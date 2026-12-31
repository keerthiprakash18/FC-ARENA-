'use client';
import { useRecoverableLoad } from '@/lib/use-recoverable-load';

import {
  type FormEvent,
  useMemo,
  useState,
} from 'react';


import {
  AppShell,
} from '@/components/app/app-shell';

import {
  FcCrest,
  FcErrorState,
  FcLoadingScreen,
  FcPageHeader,
  FcPanel,
  FcStatusBadge,
} from '@/components/fc/fc-ui';
import { FcIcon } from '@/components/fc/fc-icons';

import {
  authenticatedRequest,
  type CurrentUser,
  getCurrentUser,
} from '@/lib/auth-client';

interface AiStatus {
  enabled: boolean;
  configured: boolean;
  mode: 'READ_ONLY';
  limits: {
    perMinute: number;
    perDay: number;
  };
}

interface ChatMessage {
  id: string;
  role:
    | 'user'
    | 'assistant';
  content: string;
  engine?: 'PROVIDER' | 'LOCAL_FALLBACK';
}

const quickQuestions = [
  'What is my next match?',
  'Show my current leagues.',
  'Explain my recent stats.',
  'How do I submit a match result?',
] as const;

export default function AiPage() {

  const [
    user,
    setUser,
  ] =
    useState<CurrentUser | null>(
      null,
    );

  const [
    status,
    setStatus,
  ] =
    useState<AiStatus | null>(
      null,
    );

  const [
    messages,
    setMessages,
  ] =
    useState<ChatMessage[]>([]);

  const [
    input,
    setInput,
  ] =
    useState('');

  const [
    loading,
    setLoading,
  ] =
    useState(true);

  const [
    sending,
    setSending,
  ] =
    useState(false);

  const [
    error,
    setError,
  ] =
    useState('');

  const initialLoad = useRecoverableLoad(async signal => {
      try {
        const [
          current,
          statusResponse,
        ] =
          await Promise.all([
            getCurrentUser({ signal }),
            authenticatedRequest<{
              success: true;
              data: AiStatus;
              error: null;
            }>('/ai/status', { signal }),
          ]);

        if (signal.aborted) return;
        setUser(
          current,
        );

        setStatus(
          statusResponse.data,
        );
      } finally {
        if (!signal.aborted) setLoading(false);
      }
  });

  const playerName =
    useMemo(
      () =>
        user?.player
          ?.identity
          ?.inGameName ||
        user?.fullName ||
        'FC ARENA Player',
      [
        user,
      ],
    );

  async function ask(
    rawQuestion: string,
  ) {
    const question =
      rawQuestion
        .trim()
        .slice(
          0,
          1000,
        );

    if (
      !question ||
      sending ||
      !status?.enabled
    ) {
      return;
    }

    const userMessage:
      ChatMessage = {
        id:
          `user-${messages.length}`,
        role:
          'user',
        content:
          question,
      };

    const history =
      messages
        .slice(
          -6,
        )
        .map(
          (message) => ({
            role:
              message.role,
            content:
              message.content,
          }),
        );

    setMessages(
      (current) => [
        ...current,
        userMessage,
      ],
    );

    setInput('');
    setError('');
    setSending(true);

    try {
      const response =
        await authenticatedRequest<{
          success: true;
          data: {
            answer: string;
            generatedAt: string;
            mode: 'READ_ONLY';
            engine: 'PROVIDER' | 'LOCAL_FALLBACK';
          };
          error: null;
        }>('/ai/chat', {
          method:
            'POST',

          body:
            JSON.stringify({
              message:
                question,
              history,
            }),
        });

      setMessages(
        (current) => [
          ...current,
          {
            id:
              `assistant-${messages.length + 1}`,
            role:
              'assistant',
            content:
              response.data.answer,
            engine: response.data.engine,
          },
        ],
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to reach FC ARENA AI.',
      );
    } finally {
      setSending(false);
    }
  }

  function submit(
    event:
      FormEvent<HTMLFormElement>,
  ) {
    event.preventDefault();
    void ask(
      input,
    );
  }

  if (initialLoad.error) return <AppShell><FcErrorState message={initialLoad.error} onRetry={initialLoad.retry} /></AppShell>;
  if (
    loading ||
    !user ||
    !status
  ) {
    return (
      <FcLoadingScreen
        label="Loading FC ARENA AI..."
      />
    );
  }

  return (
    <AppShell
      playerName={
        playerName
      }
    >
      <div className="space-y-6">
        <FcPageHeader
          eyebrow="Read-only assistant"
          title="FC ARENA AI"
          subtitle="Ask about FC ARENA workflows, your leagues, tournaments, upcoming fixtures and verified statistics. The assistant cannot change competition data."
          action={
            <FcStatusBadge
              label={
                status.enabled
                  ? 'AI Ready'
                  : 'Not Configured'
              }
              tone={
                status.enabled
                  ? 'emerald'
                  : 'slate'
              }
            />
          }
        />

        {!status.enabled ? (
          <FcPanel className="p-5 sm:p-6">
            <h2 className="theme-text text-lg font-semibold">
              AI Assistant is safely disabled
            </h2>

            <p className="theme-secondary-text mt-2 text-sm leading-6">
              The FC ARENA AI module is installed, but the server-side AI provider has not been enabled. Existing FC ARENA features continue to work normally.
            </p>
          </FcPanel>
        ) : (
          <>
            <FcPanel className="p-4 sm:p-5">
              <div className="flex flex-wrap gap-2">
                {quickQuestions.map(
                  (question) => (
                    <button
                      key={
                        question
                      }
                      type="button"
                      disabled={
                        sending
                      }
                      onClick={() =>
                        void ask(
                          question,
                        )
                      }
                      className="theme-secondary-button min-h-10 rounded-[10px] border px-3.5 text-sm font-medium transition disabled:opacity-50"
                    >
                      {question}
                    </button>
                  ),
                )}
              </div>
            </FcPanel>

            <FcPanel className="min-h-[420px] p-4 sm:p-5">
              <div className="space-y-4">
                {messages.length ===
                0 ? (
                  <div className="theme-secondary-text grid min-h-[250px] place-items-center text-center text-sm leading-6">
                    <div className="flex flex-col items-center">
                      <span className="mb-3 grid h-12 w-12 place-items-center rounded-2xl border border-[var(--theme-primary)]/30 bg-[var(--theme-primary-soft)] text-[var(--theme-primary)]">
                        <FcIcon name="sparkle" size={22} />
                      </span>
                      <p className="theme-text text-base font-semibold">
                        Ask FC ARENA AI
                      </p>

                      <p className="mt-2 max-w-lg">
                        Example: “What is my next match?” or “How does result verification work?”
                      </p>
                    </div>
                  </div>
                ) : (
                  messages.map(
                    (message) => {
                      const isUser = message.role === 'user';
                      return (
                        <div
                          key={message.id}
                          className={`flex items-start gap-2.5 ${isUser ? 'flex-row-reverse' : ''}`}
                        >
                          {isUser ? (
                            <FcCrest name={playerName} imageUrl={user.player?.profileImageUrl} size="sm" />
                          ) : (
                            <span
                              aria-hidden="true"
                              className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-[#38bdf8]/40 bg-[#081320] text-[#7dd3fc]"
                            >
                              <FcIcon name="sparkle" size={17} />
                            </span>
                          )}
                          <div
                            className={
                              isUser
                                ? 'max-w-[82%] rounded-2xl rounded-tr-sm border border-[var(--theme-primary)]/35 bg-[var(--theme-primary)] px-4 py-3 text-sm leading-6 text-[var(--theme-on-primary)]'
                                : 'max-w-[86%] rounded-2xl rounded-tl-sm border border-[#38bdf8]/25 bg-[var(--theme-elevated)] px-4 py-3 text-sm leading-6 text-[var(--theme-text)] shadow-sm'
                            }
                          >
                            {!isUser ? (
                              <p className="mb-1 text-[11px] font-semibold text-[var(--theme-primary)]" aria-label="Answer source">
                                {message.engine === 'PROVIDER' ? 'AI provider · Read-only' : 'Built-in help · Read-only'}
                              </p>
                            ) : null}
                            <p className="whitespace-pre-wrap">
                              {message.content}
                            </p>
                          </div>
                        </div>
                      );
                    },
                  )
                )}

                {sending ? (
                  <div className="flex items-start gap-2.5" role="status" aria-label="Thinking">
                    <span
                      aria-hidden="true"
                      className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-[#38bdf8]/40 bg-[#081320] text-[#7dd3fc]"
                    >
                      <FcIcon name="sparkle" size={17} />
                    </span>
                    <div className="inline-flex items-center gap-1.5 rounded-2xl rounded-tl-sm border border-[#38bdf8]/25 bg-[var(--theme-elevated)] px-4 py-3.5">
                      <span className="h-2 w-2 animate-bounce rounded-full bg-[#38bdf8]" style={{ animationDelay: '0ms' }} />
                      <span className="h-2 w-2 animate-bounce rounded-full bg-[#38bdf8]" style={{ animationDelay: '150ms' }} />
                      <span className="h-2 w-2 animate-bounce rounded-full bg-[#38bdf8]" style={{ animationDelay: '300ms' }} />
                      <span className="sr-only">Thinking...</span>
                    </div>
                  </div>
                ) : null}
              </div>
            </FcPanel>

            {error ? (
              <FcErrorState
                message={
                  error
                }
              />
            ) : null}

            <FcPanel className="p-4 sm:p-5">
              <form
                onSubmit={
                  submit
                }
                className="space-y-3"
              >
                <label
                  htmlFor="ai-question"
                  className="theme-text text-sm font-semibold"
                >
                  Your question
                </label>

                <textarea
                  id="ai-question"
                  value={
                    input
                  }
                  maxLength={
                    1000
                  }
                  rows={
                    3
                  }
                  disabled={
                    sending
                  }
                  onChange={(
                    event,
                  ) =>
                    setInput(
                      event.target.value,
                    )
                  }
                  placeholder="Ask about your next match, league, tournament, stats or an FC ARENA workflow..."
                  className="theme-input w-full resize-none rounded-xl border px-4 py-3 text-sm outline-none disabled:opacity-60"
                />

                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <p className="theme-muted text-xs">
                    Read-only • {status.limits.perDay} questions/day • no competition data changes
                  </p>

                  <button
                    type="submit"
                    disabled={
                      sending ||
                      !input.trim()
                    }
                    className="theme-primary-button min-h-11 rounded-[10px] px-5 text-sm font-semibold transition disabled:opacity-50"
                  >
                    {sending
                      ? 'Sending...'
                      : 'Ask AI'}
                  </button>
                </div>
              </form>
            </FcPanel>
          </>
        )}
      </div>
    </AppShell>
  );
}
