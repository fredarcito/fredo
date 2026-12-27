// What an agent reads when the person talks to it through Fredo while it works.

/** Not a helper of the agent (it would keep it to itself), nor the end of an answer of Fredo's own Claude or of `claude -p`. */
export function hearsNow(input: { hook_event_name?: string; agent_id?: string }, codex: boolean, entry = process.env.CLAUDE_CODE_ENTRYPOINT): boolean {
  if (input.agent_id) return false;
  return input.hook_event_name !== 'Stop' || codex || (!!entry && !entry.startsWith('sdk'));
}

export function toldOutput(event: string, texts: string[]): object {
  const said = texts.map(text => JSON.stringify(text)).join('\n');
  const message = `While you work, the person has just told you this by voice, through Fredo, their desk robot. Take it as a message they typed here:\n${said}\nIt adds to what you are doing: go on with that too, unless this changes it. It was turned from speech into text: if a word makes no sense, or it asks for something that cannot be undone and is not clear, check with them first.`;
  const systemMessage = `Desde Fredo: ${texts.join(' · ')}`;
  return event === 'Stop'
    ? { decision: 'block', reason: message, systemMessage }
    : { hookSpecificOutput: { hookEventName: event, additionalContext: message }, systemMessage };
}
