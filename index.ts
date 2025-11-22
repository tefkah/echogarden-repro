import { createInterface } from "node:readline";
import {
	type AlignmentEngine,
	type RecognitionOptions,
	setGlobalOption,
} from "echogarden";
import {
	transcribeBook,
	transcribeBookPmap,
	transcribeBookSemaphore,
} from "./transcribe.ts";
import { forceGarbageCollection, getMemoryUsage } from "./util.ts";

interface EngineOption {
	name: string;
	config: Partial<RecognitionOptions>;
}

interface AlignmentOption {
	name: string;
	config: Partial<RecognitionOptions>;
}

interface ParallelOption {
	name: string;
	config: {
		concurrency: "semaphore" | "sequential" | "p-map";
		numberOfTasks: number;
	};
}

const engineOptions: EngineOption[] = [
	{ name: "default", config: { language: "en-US" } },
	{
		name: "openai-cloud",
		config: {
			language: "en-US",
			engine: "openai-cloud",
			openAICloud: {
				model: "whisper-1",
				apiKey: process.env.OPENAI_API_KEY ?? "whatever",
				baseURL: process.env.OPENAI_BASE_URL ?? "http://localhost:8080",
			},
		},
	},
	{ name: "whisper", config: { language: "en-US", engine: "whisper" } },
];

const alignmentOptions: AlignmentOption[] = [
	{ name: "default", config: {} },
	{
		name: "dtw",
		config: {
			alignment: {
				engine: "dtw" as AlignmentEngine,
			},
		},
	},
	{
		name: "dtw-ra",
		config: {
			alignment: {
				engine: "dtw-ra" as AlignmentEngine,
			},
		},
	},
	{
		name: "dtw-ea",
		config: {
			alignment: {
				engine: "dtw-ea" as AlignmentEngine,
			},
		},
	},
];

const parallelOptions: (Omit<ParallelOption, "config"> & {
	config: Omit<ParallelOption["config"], "numberOfTasks">;
})[] = [
	{ name: "semaphore", config: { concurrency: "semaphore" } },
	{ name: "sequential", config: { concurrency: "sequential" } },
	{ name: "p-map", config: { concurrency: "p-map" } },
];

const parseConfig = (
	input: string,
): {
	engine: EngineOption;
	alignment: AlignmentOption;
	parallel: ParallelOption;
	failureIndex: number;
} | null => {
	if (input.length !== 5) return null;

	const [char0, char1, char2, char3, char4] = input.split("");

	if (!char0 || !char1 || !char2 || !char3 || !char4) return null;

	const engineIndex = Number.parseInt(char0, 10) - 1;
	const alignmentIndex = Number.parseInt(char1, 10) - 1;
	const failureIndex = Number.parseInt(char2, 10) - 1;
	const parallelIndex = Number.parseInt(char3, 10) - 1;
	const numberOfTasks = Number.parseInt(char4, 10);

	if (
		Number.isNaN(engineIndex) ||
		Number.isNaN(alignmentIndex) ||
		Number.isNaN(failureIndex) ||
		Number.isNaN(parallelIndex) ||
		Number.isNaN(numberOfTasks)
	) {
		return null;
	}

	const engine = engineOptions[engineIndex];
	const alignment = alignmentOptions[alignmentIndex];
	const parallel = parallelOptions[parallelIndex];

	if (!engine || !alignment || !parallel) {
		return null;
	}

	return {
		engine,
		alignment,
		failureIndex,
		parallel: {
			name: parallel.name,
			config: {
				concurrency: parallel.config.concurrency,
				numberOfTasks: numberOfTasks,
			},
		},
	};
};

const displayMenu = () => {
	console.log("\n=== echogarden memory leak reproducer ===");
	console.log("\nengines:");
	engineOptions.forEach((e, i) => {
		console.log(`  ${i + 1}. ${e.name}`);
	});
	console.log("\nalignment:");
	alignmentOptions.forEach((a, i) => {
		console.log(`  ${i + 1}. ${a.name}`);
	});
	console.log("\nfail at n-th audio file (select 0 for no failure):");
	console.log("\nparallelism mode:");
	parallelOptions.forEach((p, i) => {
		console.log(`  ${i + 1}. ${p.name}`);
	});
	console.log("\nnumber of simultaneous transcription tasks (1-10):");
	console.log(
		"\n enter 5 digits (engine, alignment, failure, parallel, numberOfTasks), e.g. '11111' for default/default/no-fail/semaphore/1",
	);
	console.log(
		"the sequence that most easily triggers the error is '11313' (default/default/fail-middle/semaphore/3).\nYou will see that the process will continue to run even after the failure.",
	);

	console.log("or enter a command:");
	console.log("  gc - force garbage collection");
	console.log("  mem - show memory usage");
	console.log("  quit - exit program");
};

const startInteractiveMode = async () => {
	const rl = createInterface({
		input: process.stdin,
		output: process.stdout,
	});

	const prompt = () => {
		rl.question("> ", async (input) => {
			const command = input.trim().toLowerCase();

			if (command === "quit" || command === "exit" || command === "q") {
				rl.close();
				return;
			}

			if (command === "gc") {
				forceGarbageCollection();
				prompt();
				return;
			}

			if (command === "mem") {
				console.log("\ncurrent memory:", getMemoryUsage());
				prompt();
				return;
			}

			if (command === "help" || command === "h" || command === "?") {
				displayMenu();
				prompt();
				return;
			}

			const config = parseConfig(command);
			if (!config) {
				console.log(
					"invalid input. enter 5 digits (e.g. '11111') or 'help' for options",
				);
				prompt();
				return;
			}

			console.log(`\nrunning configuration:`);
			console.log(`  engine: ${config.engine.name}`);
			console.log(`  alignment: ${config.alignment.name}`);
			console.log(`  fail at: ${config.failureIndex}`);
			console.log(`  parallel: ${config.parallel.name}`);
			console.log(`  numberOfTasks: ${config.parallel.config.numberOfTasks}`);

			const recognitionOptions: RecognitionOptions = {
				...config.engine.config,
				alignment: {
					...config.engine.config.alignment,
					...config.alignment.config.alignment,
				},
			};

			setGlobalOption("logLevel", "warning");
			try {
				switch (config.parallel.config.concurrency) {
					case "semaphore":
						await transcribeBookSemaphore(
							recognitionOptions,
							config.parallel.config.numberOfTasks,
							config.failureIndex,
						);
						break;
					case "sequential":
						await transcribeBook(recognitionOptions, config.failureIndex);
						break;
					case "p-map":
						await transcribeBookPmap(
							recognitionOptions,
							config.parallel.config.numberOfTasks,
							config.failureIndex,
						);
						break;
					default:
						throw new Error(
							`invalid concurrency mode: ${config.parallel.config.concurrency}`,
						);
				}
			} catch (error) {
				console.log(error);
				console.error(
					"transcription failed with error:",
					error instanceof Error ? error.message : String(error),
				);
			}

			prompt();
		});
	};

	displayMenu();
	prompt();
};

startInteractiveMode();
