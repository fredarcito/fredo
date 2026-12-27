import { describe, expect, it } from 'vitest';
import { answersFor, questionAsks } from '../src/question.ts';

const call = (questions: unknown[]) => ({
  hook_event_name: 'PermissionRequest', session_id: 's', tool_name: 'AskUserQuestion', tool_input: { questions },
});
const where = { question: '¿Dónde están los comentarios?', header: 'Fuente',
  options: [{ label: 'GitHub', description: 'Un PR' }, { label: 'Linear' }], multiSelect: false };

describe('AskUserQuestion on Fredo', () => {
  it('asks each question with its options and the full text behind Ver más', () => {
    const asks = questionAsks(call([where]), 'es')!;
    expect(asks).toHaveLength(1);
    expect(asks[0]).toMatchObject({
      label: 'CLAUDE CODE', title: 'Fuente', options: ['GitHub', 'Linear'],
      detail: '¿Dónde están los comentarios?\n1. GitHub — Un PR\n2. Linear',
    });
    expect(questionAsks(call([{ ...where, header: undefined }]), 'en')![0]!.title).toBe('Claude asks you');
  });

  it('leaves multiple choice and other tools to the terminal', () => {
    expect(questionAsks(call([{ ...where, multiSelect: true }]), 'es')).toBeNull();
    expect(questionAsks({ ...call([where]), tool_name: 'Bash' }, 'es')).toBeNull();
  });

  it('answers with the chosen labels keyed by question, or not at all', () => {
    const input = call([where]);
    expect(answersFor(input, [{ id: 'a', approved: true, choice: 'Linear' }])).toEqual({
      hookSpecificOutput: {
        hookEventName: 'PermissionRequest',
        decision: { behavior: 'allow', updatedInput: { questions: [where], answers: { '¿Dónde están los comentarios?': 'Linear' } } },
      },
    });
    expect(answersFor(input, [{ id: 'a', approved: null, reason: 'cancelled' }])).toBeNull();
  });
});
