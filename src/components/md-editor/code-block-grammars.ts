import { common, type createLowlight } from "lowlight";

export function registerCommonGrammars(
  instance: ReturnType<typeof createLowlight>,
) {
  instance.register(common);
}
