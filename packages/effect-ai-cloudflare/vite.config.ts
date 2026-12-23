import { type CoverageFloor, packageConfig } from "../../vite.package.ts";

// Coverage ratchet: the measured % at adoption (in the comments),
// rounded down to the integer. Raise a metric as coverage rises; never lower one.
export const coverageFloor: CoverageFloor = {
  lines: 99, // 99.38
  branches: 100, // 100
  functions: 98, // 98.78
  statements: 99, // 99.41
};

export default packageConfig({
  coverageFloor,
  entry: {
    index: "src/index.ts",
    Anthropic: "src/Anthropic.ts",
    Binding: "src/Binding.ts",
    Cohere: "src/Cohere.ts",
    Gateway: "src/Gateway.ts",
    OpenAiModeration: "src/OpenAiModeration.ts",
    Url: "src/Url.ts",
    WorkersAi: "src/WorkersAi.ts",
    WorkersAiDocumentParseModel: "src/WorkersAiDocumentParseModel.ts",
    WorkersAiRun: "src/WorkersAiRun.ts",
  },
});
