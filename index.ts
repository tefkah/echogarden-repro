import { mkdir, readdir, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { AsyncSemaphore } from "@esfx/async-semaphore";
import {
	type AlignmentEngine,
	type RecognitionEngine,
	type RecognitionOptions,
	type RecognitionResult,
	recognize,
} from "echogarden";

type Transcription = Pick<RecognitionResult, "transcript" | "wordTimeline">;

interface EngineOption {
	name: string;
	config: Partial<RecognitionOptions>;
}

interface AlignmentOption {
	name: string;
	config: Partial<RecognitionOptions>;
}

interface FailureOption {
	name: string;
	failOnIndex?: number;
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

const failureOptions: FailureOption[] = [
	{ name: "no-fail", failOnIndex: undefined },
	{ name: "fail-first", failOnIndex: 0 },
	{ name: "fail-middle", failOnIndex: 3 },
];

const __dirname = fileURLToPath(new URL(".", import.meta.url));
const outputDirectory = join(__dirname, "transcriptions");
await mkdir(outputDirectory, { recursive: true });

const getMemoryUsage = () => {
	const usage = process.memoryUsage();
	return {
		rss: `${Math.round(usage.rss / 1024 / 1024)} MB`,
		heapTotal: `${Math.round(usage.heapTotal / 1024 / 1024)} MB`,
		heapUsed: `${Math.round(usage.heapUsed / 1024 / 1024)} MB`,
		external: `${Math.round(usage.external / 1024 / 1024)} MB`,
	};
};

const forceGarbageCollection = () => {
	if (global.gc) {
		console.log("\nbefore gc:", getMemoryUsage());
		global.gc();
		console.log("after gc:", getMemoryUsage());
	} else {
		console.log("garbage collection not available. run with --expose-gc flag");
	}
};

const transcribeFile = async (
	audioFilePath: string,
	outputPath: string,
	options: RecognitionOptions,
	shouldFail = false,
): Promise<Transcription | null> => {
	if (shouldFail) {
		throw new Error("simulated transcription failure");
	}

	const result = await recognize(audioFilePath, options);

	const transcription: Transcription = {
		transcript: result.transcript,
		wordTimeline: result.wordTimeline,
	};

	await writeFile(outputPath, JSON.stringify(transcription, null, 2));

	return transcription;
};

const transcribeBook = async (
	recognitionOptions: RecognitionOptions,
	failOnIndex?: number,
): Promise<{ success: number; failed: number }> => {
	const semaphore = new AsyncSemaphore(1);
	const audioDirectory = join(__dirname, "audio");
	const audioFiles = await readdir(audioDirectory);
	const mp3Files = audioFiles.filter((f) => f.endsWith(".mp3")).sort();
	const transcriptions: Transcription[] = [];

	console.log(`\nfound ${mp3Files.length} audio files`);
	console.log("memory before:", getMemoryUsage());

	let successCount = 0;
	let failedCount = 0;

	await Promise.all(
		mp3Files.map(async (audioFile, index) => {
			await semaphore.wait();
			try {
				const audioPath = join(audioDirectory, audioFile);
				const outputPath = join(
					outputDirectory,
					basename(audioFile, ".mp3") + ".json",
				);

				const shouldFail = failOnIndex === index;

				try {
					console.log(
						`[${index + 1}/${mp3Files.length}] transcribing: ${audioFile}`,
					);
					const transcription = await transcribeFile(
						audioPath,
						outputPath,
						recognitionOptions,
						shouldFail,
					);
					if (transcription) {
						transcriptions.push(transcription);
					}
					console.log(
						`[${index + 1}/${mp3Files.length}] completed: ${audioFile}`,
					);
					console.log("memory:", getMemoryUsage());
					successCount++;
				} catch (error) {
					console.error(
						`[${index + 1}/${mp3Files.length}] failed: ${audioFile} - ${error instanceof Error ? error.message : String(error)}`,
					);
					console.log("memory:", getMemoryUsage());
					failedCount++;

					throw error;
				}
			} finally {
				semaphore.release();
			}
		}),
	);

	console.log("memory after all:", getMemoryUsage());
	console.log(`completed: ${successCount} success, ${failedCount} failed`);

	return { success: successCount, failed: failedCount, transcriptions };
};

const parseConfig = (
	input: string,
): {
	engine: EngineOption;
	alignment: AlignmentOption;
	failure: FailureOption;
} | null => {
	if (input.length !== 3) return null;

	const char0 = input[0];
	const char1 = input[1];
	const char2 = input[2];

	if (!char0 || !char1 || !char2) return null;

	const engineIndex = Number.parseInt(char0, 10) - 1;
	const alignmentIndex = Number.parseInt(char1, 10) - 1;
	const failureIndex = Number.parseInt(char2, 10) - 1;

	if (
		Number.isNaN(engineIndex) ||
		Number.isNaN(alignmentIndex) ||
		Number.isNaN(failureIndex)
	) {
		return null;
	}

	const engine = engineOptions[engineIndex];
	const alignment = alignmentOptions[alignmentIndex];
	const failure = failureOptions[failureIndex];

	if (!engine || !alignment || !failure) {
		return null;
	}

	return { engine, alignment, failure };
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
	console.log("\nfailure:");
	failureOptions.forEach((f, i) => {
		console.log(`  ${i + 1}. ${f.name}`);
	});
	console.log(
		"\nenter 3 digits (engine, alignment, failure), e.g. '111' for default/default/no-fail",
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
					"invalid input. enter 3 digits (e.g. '111') or 'help' for options",
				);
				prompt();
				return;
			}

			console.log(`\nrunning configuration:`);
			console.log(`  engine: ${config.engine.name}`);
			console.log(`  alignment: ${config.alignment.name}`);
			console.log(`  failure: ${config.failure.name}`);

			const recognitionOptions: RecognitionOptions = {
				...config.engine.config,
				alignment: {
					...config.engine.config.alignment,
					...config.alignment.config.alignment,
				},
			};

			try {
				await transcribeBook(recognitionOptions, config.failure.failOnIndex);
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
