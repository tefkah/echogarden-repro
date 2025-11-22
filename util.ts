export const getMemoryUsage = () => {
	const usage = process.memoryUsage();
	return {
		rss: `${Math.round(usage.rss / 1024 / 1024)} MB`,
		heapTotal: `${Math.round(usage.heapTotal / 1024 / 1024)} MB`,
		heapUsed: `${Math.round(usage.heapUsed / 1024 / 1024)} MB`,
		external: `${Math.round(usage.external / 1024 / 1024)} MB`,
	};
};

export const forceGarbageCollection = () => {
	if (global.gc) {
		console.log("\nbefore gc:", getMemoryUsage());
		global.gc();
		console.log("after gc:", getMemoryUsage());
	} else {
		console.log("garbage collection not available. run with --expose-gc flag");
	}
};
