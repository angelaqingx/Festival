interface CapacityClaim {
	seconds: number;
	roomSeconds: ReadonlyMap<string, number>;
}

interface Edge {
	to: number;
	remaining: number;
	reverse: Edge;
}

// Time is divisible for this upper-bound check. No entries or time slots are assigned.
export function hasEnoughSharedCapacity(
	claims: CapacityClaim[],
	resources: ReadonlyMap<string, number>,
): boolean {
	const graph: Edge[][] = [[], []];
	const source = 0;
	const sink = 1;
	function connect(from: number, to: number, seconds: number) {
		const reverse = { to: from, remaining: 0 } as Edge;
		const forward = { to, remaining: seconds, reverse };
		reverse.reverse = forward;
		graph[from].push(forward);
		graph[to].push(reverse);
	}
	const roomNodes = new Map<string, number>();
	for (const [key, seconds] of resources) {
		roomNodes.set(key, graph.length);
		graph.push([]);
		connect(graph.length - 1, sink, seconds);
	}
	let remaining = 0;
	for (const claim of claims) {
		const node = graph.length;
		graph.push([]);
		connect(source, node, claim.seconds);
		remaining += claim.seconds;
		for (const [key, seconds] of claim.roomSeconds) {
			const roomNode = roomNodes.get(key);
			if (roomNode !== undefined) connect(node, roomNode, seconds);
		}
	}

	while (remaining > 0) {
		const parents = new Map<number, Edge>();
		const queue = [source];
		for (
			let index = 0;
			index < queue.length && !parents.has(sink);
			index += 1
		) {
			for (const edge of graph[queue[index]]) {
				if (edge.remaining <= 0 || edge.to === source || parents.has(edge.to))
					continue;
				parents.set(edge.to, edge);
				queue.push(edge.to);
			}
		}
		if (!parents.has(sink)) return false;

		const path: Edge[] = [];
		let edge = parents.get(sink);
		while (edge) {
			path.push(edge);
			edge = parents.get(edge.reverse.to);
		}
		const seconds = path.reduce(
			(capacity, item) => Math.min(capacity, item.remaining),
			remaining,
		);
		for (const item of path) {
			item.remaining -= seconds;
			item.reverse.remaining += seconds;
		}
		remaining -= seconds;
	}
	return true;
}
