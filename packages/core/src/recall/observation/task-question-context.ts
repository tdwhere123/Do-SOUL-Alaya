import { AsyncLocalStorage } from "node:async_hooks";
import type { TaskContract } from "@do-soul/alaya-protocol";
import { compilePositiveRequirement } from "./positive-constraint-grounding.js";

type HostRequirement = ReturnType<typeof compilePositiveRequirement>;
const boundRequirements = new WeakMap<TaskContract, HostRequirement>();
const executingRequirement = new AsyncLocalStorage<Readonly<{ contract: TaskContract; requirement: HostRequirement }>>();

export function bindHostQuestion(contract: TaskContract, question: string | undefined): HostRequirement {
  const requirement = compilePositiveRequirement(question, contract);
  if (question !== undefined) boundRequirements.set(contract, requirement);
  return requirement;
}

export function hostQuestionRequirement(contract: TaskContract): HostRequirement | undefined {
  const direct = boundRequirements.get(contract);
  if (direct !== undefined) return direct;
  const scope = executingRequirement.getStore();
  return scope !== undefined && scope.contract.query_digest === contract.query_digest &&
    scope.contract.task_revision === contract.task_revision ? scope.requirement : undefined;
}

/** The execution capture can copy the contract. A worker receives the original host query. */
export function withHostQuestion<T>(contract: TaskContract, question: string | undefined, execute: () => T): T {
  const requirement = boundRequirements.get(contract) ?? compilePositiveRequirement(question, contract);
  return executingRequirement.run({ contract, requirement }, execute);
}
