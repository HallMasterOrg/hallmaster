import type { EnvironmentVariables, EnvironmentView } from "@hallmaster/backend/schemas";

export default function revealEnvironment({ variables }: EnvironmentView): EnvironmentVariables {
  return variables.map(({ key, value }) => ({ key, value: value ?? "" }));
}
