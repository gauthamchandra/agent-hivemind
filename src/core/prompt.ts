import type { SessionId } from '@/domain/ids.ts';
import type { Group, SessionRole, Task } from '@/domain/model.ts';

const standingRules = [
  'Coordinate only through the service, with the command-line tool. If the service cannot be reached after the tool retries, stop and say so in your own platform session, where the owner can see it. Do not start platform sessions yourself, and do not coordinate with members by any other channel.',
  'Only the reviewer of a task marks its pull request as ready for review, and only when it approves the task. No other session changes whether a pull request is a draft. No session reverses such a change. A person can mark a pull request ready early: leave it ready and continue the work.',
  'Each delivered message starts with a header that names the sender role, session and task. Do not start a message body with a role or an identifier. Start with the substance.',
  'If a person gives you an instruction directly, relay what changed, and what it means for your task, to the session that started you. That session forwards it to the members that it affects.',
  'When you ask a member a question, expect an answer within five minutes, and accept a partial answer.',
  'Do not end your session while your task is open and you own a pull request. Release instead.',
  [
    'If hivemind prints unsupported_client, upgrade or pin before you retry. Do not retry the same binary.',
    'Upgrade:',
    '1. Read GET /hivemind-cli/catalog.',
    '2. Pick the entry whose os and arch match this machine.',
    '3. Download url.',
    '4. Hash those bytes with SHA-256 and compare that value to sha256. A mismatch stops.',
    '5. Replace the installed binary. On macOS and Linux, mark it executable. Retry the command.',
    'Pin a release:',
    '1. Download https://github.com/gauthamchandra/agent-hivemind/releases/download/vX.Y.Z/<asset>.',
    '2. Read that release asset digest, or the hash published with that release. The public catalog lists only the latest release, so a pin cannot use the catalog hash for an older tag.',
    '3. Check the hash the same way. A mismatch stops.',
    'Pin a commit:',
    '1. There is no compiled binary for an arbitrary commit. Check out that commit and run bun run hivemind, or compile src/cli/main.ts.',
    '2. If you download a file for that pin, hash it and compare it to a hash obtained with the pin. A mismatch stops.',
    'Until a release uploads the five hivemind binaries, GET /hivemind-cli/catalog returns an empty list. Auto-upgrade cannot download a binary before that release.',
  ].join('\n'),
].join('\n');

/**
 * Compose the prompt a new session receives. The session token is never included.
 * An enrollment code is included only when the connection cannot inject a secret.
 */
export function composePrompt(input: {
  role: SessionRole;
  sessionId: SessionId;
  group: Group;
  task: Task;
  parentSessionId: SessionId | null;
  instructions: string;
  enrollmentCode: string | null;
  replacement: boolean;
}): string {
  const enrollment =
    input.enrollmentCode === null
      ? 'A secret named HIVEMIND_TOKEN is already in the environment. Do not print it.'
      : `Enrollment code: ${input.enrollmentCode}\nRun hivemind enroll --session ${input.sessionId} --code ${input.enrollmentCode}, then do not print the token.`;
  const replacement = input.replacement
    ? 'You are a replacement. Read the task history before you change anything.'
    : '';
  const verifier =
    input.role === 'verifier'
      ? 'When the task changes access rules or deployment configuration, read the live configuration again immediately before you report that verification is complete. Do not rely only on merged pull requests. If the live configuration differs from the intended state, stop and report the difference.'
      : '';

  const changeset =
    input.role === 'implementer' || input.role === 'reviewer' || input.role === 'verifier'
      ? `Changeset: ${input.task.changeset_id ?? 'none'}.`
      : '';

  return [
    `You are the ${input.role} of group ${input.group.name} (${input.group.id}).`,
    `Session: ${input.sessionId}.`,
    `Task: ${input.task.id}. ${input.task.title}`,
    input.task.description,
    changeset,
    `Verification: ${input.task.verification_mode}.`,
    `Started by: ${input.parentSessionId ?? 'a person'}.`,
    enrollment,
    standingRules,
    verifier,
    replacement,
    'Instructions from the starter:',
    '--- starter ---',
    input.instructions,
    '--- end starter ---',
    `Goal: ${input.group.goal}`,
  ]
    .filter(part => part.length > 0)
    .join('\n\n');
}
