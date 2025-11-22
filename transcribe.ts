import { mkdir, readdir, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { AsyncSemaphore } from "@esfx/async-semaphore";
import {
	type RecognitionOptions,
	type RecognitionResult,
	recognize,
} from "echogarden";
import pMap from "p-map";
import { getMemoryUsage } from "./util.ts";

type Transcription = Pick<RecognitionResult, "transcript" | "wordTimeline">;

const outputDirectory = new URL("transcriptions", import.meta.url).pathname;
await mkdir(outputDirectory, { recursive: true });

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

export const transcribeBook = async (
	recognitionOptions: RecognitionOptions,
	failOnIndex?: number,
): Promise<{
	success: number;
	failed: number;
	transcriptions: Transcription[];
}> => {
	const audioDirectory = new URL("audio", import.meta.url).pathname;
	const audioFiles = await readdir(audioDirectory);
	const mp3Files = audioFiles.filter((f) => f.endsWith(".mp3")).sort();
	const transcriptions: Transcription[] = [];

	console.log(`\nfound ${mp3Files.length} audio files`);
	console.log("memory before:", getMemoryUsage());

	let successCount = 0;
	let failedCount = 0;

	const engine = recognitionOptions.engine ?? "whisper";

	for (let index = 0; index < mp3Files.length; index++) {
		const audioFile = mp3Files[index];
		if (!audioFile) continue;

		const audioPath = join(audioDirectory, audioFile);
		const outputPath = join(
			outputDirectory,
			basename(audioFile, ".mp3") + ".json",
		);

		const shouldFail = failOnIndex === index;

		try {
			console.log(
				`[${index + 1}/${mp3Files.length}] transcribing (mode: sequential. engine: ${engine}): ${audioFile}`,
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
				`[${index + 1}/${mp3Files.length}] completed (mode: sequential. engine: ${engine}): ${audioFile}`,
			);
			console.log("memory:", getMemoryUsage());
			successCount++;
		} catch (error) {
			console.error(
				`[${index + 1}/${mp3Files.length}] failed (mode: sequential. engine: ${engine}): ${audioFile} - ${error instanceof Error ? error.message : String(error)}`,
			);
			console.log("memory:", getMemoryUsage());
			failedCount++;

			if (!shouldFail) {
				throw error;
			}
		}
	}

	console.log("memory after all:", getMemoryUsage());
	console.log(`completed: ${successCount} success, ${failedCount} failed`);

	return { success: successCount, failed: failedCount, transcriptions };
};

export const transcribeBookSemaphore = async (
	recognitionOptions: RecognitionOptions,
	numberOfTasks: number,
	failOnIndex?: number,
): Promise<{
	success: number;
	failed: number;
	transcriptions: Transcription[];
}> => {
	const semaphore = new AsyncSemaphore(numberOfTasks);
	const audioDirectory = new URL("audio", import.meta.url).pathname;
	const audioFiles = await readdir(audioDirectory);
	const mp3Files = audioFiles.filter((f) => f.endsWith(".mp3")).sort();
	const transcriptions: Transcription[] = [];

	console.log(`\nfound ${mp3Files.length} audio files`);
	console.log("memory before:", getMemoryUsage());

	let successCount = 0;
	let failedCount = 0;

	const engine = recognitionOptions.engine ?? "whisper";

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
						`[${index + 1}/${mp3Files.length}] transcribing (mode: semaphore (${numberOfTasks} tasks). engine: ${engine}): ${audioFile}`,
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
						`[${index + 1}/${mp3Files.length}] completed (mode: semaphore (${numberOfTasks} tasks). engine: ${engine}): ${audioFile}`,
					);
					console.log("memory:", getMemoryUsage());
					successCount++;
				} catch (error) {
					console.error(
						`[${index + 1}/${mp3Files.length}] failed (mode: semaphore (${numberOfTasks} tasks). engine: ${engine}): ${audioFile} - ${error instanceof Error ? error.message : String(error)}`,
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

export const transcribeBookPmap = async (
	recognitionOptions: RecognitionOptions,
	numberOfTasks: number,
	failOnIndex?: number,
): Promise<{
	success: number;
	failed: number;
	transcriptions: Transcription[];
}> => {
	const audioDirectory = new URL("audio", import.meta.url).pathname;
	const audioFiles = await readdir(audioDirectory);
	const mp3Files = audioFiles.filter((f) => f.endsWith(".mp3")).sort();
	const transcriptions: Transcription[] = [];

	console.log(`\nfound ${mp3Files.length} audio files`);
	console.log("memory before:", getMemoryUsage());

	let successCount = 0;
	let failedCount = 0;

	const engine = recognitionOptions.engine ?? "whisper";

	await pMap(
		mp3Files,
		async (audioFile, index) => {
			const audioPath = join(audioDirectory, audioFile);
			const outputPath = join(
				outputDirectory,
				basename(audioFile, ".mp3") + ".json",
			);

			const shouldFail = failOnIndex === index;

			try {
				console.log(
					`[${index + 1}/${mp3Files.length}] transcribing (mode: p-map (${numberOfTasks} tasks). engine: ${engine}): ${audioFile}`,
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
					`[${index + 1}/${mp3Files.length}] completed (mode: p-map (${numberOfTasks} tasks). engine: ${engine}): ${audioFile}`,
				);
				console.log("memory:", getMemoryUsage());
				successCount++;
			} catch (error) {
				console.error(
					`[${index + 1}/${mp3Files.length}] failed (mode: p-map (${numberOfTasks} tasks). engine: ${engine}): ${audioFile} - ${error instanceof Error ? error.message : String(error)}`,
				);
				console.log("memory:", getMemoryUsage());
				failedCount++;

				throw error;
			}
		},
		{ concurrency: numberOfTasks },
	);

	console.log("memory after all:", getMemoryUsage());
	console.log(`completed: ${successCount} success, ${failedCount} failed`);

	return { success: successCount, failed: failedCount, transcriptions };
};
