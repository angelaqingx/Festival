import { describe, expect, test } from "bun:test";
import * as v from "valibot";
import {
	buildDefaultEnsembleGroupName,
	buildEnsembleEligibilityBlockers,
	ClassEligibilityResultSchema,
	CreateEnsembleDraftInputSchema,
	CreateFestivalClassInputSchema,
	DEFAULT_ENSEMBLE_MAX_PERFORMERS,
	DEFAULT_ENSEMBLE_MIN_PERFORMERS,
	ENSEMBLE_JOIN_CODE_REGEX,
	EnsembleJoinCodeSchema,
	evaluateEnsembleEligibility,
	JoinEnsembleByCodeInputSchema,
	MIN_ENSEMBLE_PERFORMERS,
	UpdateEnsembleDraftInputSchema,
	UpdateFestivalClassInputSchema,
} from "../src/index.js";

describe("ensemble registration constants and helpers", () => {
	test("exports expected ensemble constants", () => {
		expect(DEFAULT_ENSEMBLE_MIN_PERFORMERS).toBe(3);
		expect(DEFAULT_ENSEMBLE_MAX_PERFORMERS).toBe(6);
		expect(MIN_ENSEMBLE_PERFORMERS).toBe(2);
		expect(ENSEMBLE_JOIN_CODE_REGEX.test("012345")).toBe(true);
		expect(ENSEMBLE_JOIN_CODE_REGEX.test("12345")).toBe(false);
		expect(ENSEMBLE_JOIN_CODE_REGEX.test("1234567")).toBe(false);
		expect(ENSEMBLE_JOIN_CODE_REGEX.test("12345a")).toBe(false);
	});

	test("buildDefaultEnsembleGroupName maps 2..6 to Duo..Sextet and others to Ensemble", () => {
		expect(buildDefaultEnsembleGroupName("Alice", 2)).toBe("Alice Duo");
		expect(buildDefaultEnsembleGroupName("Alice", 3)).toBe("Alice Trio");
		expect(buildDefaultEnsembleGroupName("Alice", 4)).toBe("Alice Quartet");
		expect(buildDefaultEnsembleGroupName("Alice", 5)).toBe("Alice Quintet");
		expect(buildDefaultEnsembleGroupName("Alice", 6)).toBe("Alice Sextet");
		expect(buildDefaultEnsembleGroupName("Alice", 7)).toBe("Alice Ensemble");
		expect(buildDefaultEnsembleGroupName("Alice", 10)).toBe("Alice Ensemble");
		expect(buildDefaultEnsembleGroupName("Alice", 1)).toBe("Alice Ensemble");
		expect(buildDefaultEnsembleGroupName("  ", 3)).toBe("Performer Trio");
	});

	test("evaluateEnsembleEligibility applies oldest-performer age bracket and performer count bounds", () => {
		// Primary is 12, partners are 13 and 15 -> oldestAge is 15
		const inBracket = evaluateEnsembleEligibility({
			memberAges: [12, 13, 15],
			minimumAge: 13,
			maximumAge: 16,
			minimumPerformers: 3,
			maximumPerformers: 6,
		});
		expect(inBracket).toEqual({
			eligible: true,
			oldestAge: 15,
			memberCount: 3,
			ageEligible: true,
			sizeEligible: true,
			reasons: [],
		});

		// Primary 12 is within 10..14, but oldest partner (15) exceeds maximumAge 14 -> ineligible
		const tooOld = evaluateEnsembleEligibility({
			memberAges: [12, 13, 15],
			minimumAge: 10,
			maximumAge: 14,
			minimumPerformers: 3,
			maximumPerformers: 6,
		});
		expect(tooOld.eligible).toBe(false);
		expect(tooOld.oldestAge).toBe(15);
		expect(tooOld.ageEligible).toBe(false);
		expect(tooOld.sizeEligible).toBe(true);
		expect(tooOld.reasons).toHaveLength(1);

		// Below minimumAge
		const tooYoung = evaluateEnsembleEligibility({
			memberAges: [8, 9, 10],
			minimumAge: 11,
			maximumAge: 14,
			minimumPerformers: 3,
			maximumPerformers: 6,
		});
		expect(tooYoung.eligible).toBe(false);
		expect(tooYoung.oldestAge).toBe(10);
		expect(tooYoung.ageEligible).toBe(false);

		// Below minimumPerformers
		const tooFew = evaluateEnsembleEligibility({
			memberAges: [12, 14],
			minimumAge: 10,
			maximumAge: 16,
			minimumPerformers: 3,
			maximumPerformers: 6,
		});
		expect(tooFew.eligible).toBe(false);
		expect(tooFew.sizeEligible).toBe(false);
		expect(tooFew.ageEligible).toBe(true);

		// Above maximumPerformers
		const tooMany = evaluateEnsembleEligibility({
			memberAges: [12, 13, 14, 15, 16],
			minimumAge: 10,
			maximumAge: 18,
			minimumPerformers: 2,
			maximumPerformers: 4,
		});
		expect(tooMany.eligible).toBe(false);
		expect(tooMany.sizeEligible).toBe(false);
		expect(tooMany.ageEligible).toBe(true);

		// Empty roster
		const empty = evaluateEnsembleEligibility({
			memberAges: [],
			minimumAge: 10,
			maximumAge: 18,
			minimumPerformers: 3,
			maximumPerformers: 6,
		});
		expect(empty.eligible).toBe(false);
		expect(empty.oldestAge).toBeNull();
		expect(empty.ageEligible).toBe(false);
		expect(empty.sizeEligible).toBe(false);
	});

	test("validates minimumPerformers and maximumPerformers in class input schemas", () => {
		const base = {
			displayName: "Chamber Trio",
			classSubtypeId: "sub_ensemble",
			divisionId: "div_strings",
			minimumAge: 10,
			maximumAge: 18,
			price: "60.00",
			performanceMinutes: 15,
		};

		expect(v.safeParse(CreateFestivalClassInputSchema, base).success).toBe(
			true,
		);
		expect(
			v.safeParse(CreateFestivalClassInputSchema, {
				...base,
				minimumPerformers: 2,
				maximumPerformers: 4,
			}).success,
		).toBe(true);
		expect(
			v.safeParse(CreateFestivalClassInputSchema, {
				...base,
				minimumPerformers: 1,
				maximumPerformers: 4,
			}).success,
		).toBe(false);
		expect(
			v.safeParse(CreateFestivalClassInputSchema, {
				...base,
				minimumPerformers: 5,
				maximumPerformers: 4,
			}).success,
		).toBe(false);
		expect(
			v.safeParse(CreateFestivalClassInputSchema, {
				...base,
				minimumPerformers: 8,
			}).success,
		).toBe(false);
		expect(
			v.safeParse(UpdateFestivalClassInputSchema, {
				minimumPerformers: 5,
				maximumPerformers: 4,
			}).success,
		).toBe(false);
		expect(
			v.safeParse(UpdateFestivalClassInputSchema, {
				minimumPerformers: 2,
				maximumPerformers: 4,
			}).success,
		).toBe(true);
	});

	test("validates ensemble draft, join, update, and blocker schemas", () => {
		const validPiece = {
			title: "Trio in D Minor",
			composer: "Mendelssohn",
			durationSeconds: 360,
		};

		expect(
			v.safeParse(CreateEnsembleDraftInputSchema, {
				festivalClassId: "class-ens-1",
				primaryChildId: "child-1",
				teacherMembershipId: "tm-1",
				pieces: [validPiece],
			}).success,
		).toBe(true);
		expect(
			v.safeParse(CreateEnsembleDraftInputSchema, {
				festivalClassId: "class-ens-1",
				primaryChildId: "child-1",
				teacherMembershipId: "tm-1",
				pieces: [],
			}).success,
		).toBe(false);

		const parsedJoin = v.safeParse(JoinEnsembleByCodeInputSchema, {
			joinCode: " 012345 ",
			childId: "child-2",
		});
		expect(parsedJoin.success).toBe(true);
		if (parsedJoin.success) {
			expect(parsedJoin.output.joinCode).toBe("012345");
		}
		expect(
			v.safeParse(JoinEnsembleByCodeInputSchema, {
				joinCode: "12345",
				childId: "child-2",
			}).success,
		).toBe(false);
		expect(v.safeParse(EnsembleJoinCodeSchema, "abcdef").success).toBe(false);

		expect(
			v.safeParse(UpdateEnsembleDraftInputSchema, {
				performingGroupName: "Emerald Trio",
				festivalClassId: "class-ens-2",
				accompanistMembershipId: null,
			}).success,
		).toBe(true);
		expect(
			v.safeParse(UpdateEnsembleDraftInputSchema, {
				performingGroupName: "   ",
			}).success,
		).toBe(false);

		const evaluation = evaluateEnsembleEligibility({
			memberAges: [12, 15],
			minimumAge: 8,
			maximumAge: 13,
			minimumPerformers: 3,
			maximumPerformers: 6,
		});
		const blockers = buildEnsembleEligibilityBlockers({
			groupName: "Alice Trio",
			evaluation,
			minimumPerformers: 3,
			maximumPerformers: 6,
			minimumAge: 8,
			maximumAge: 13,
		});
		expect(blockers).toHaveLength(2);
		expect(blockers[0]?.kind).toBe("below_minimum");
		expect(blockers[1]?.kind).toBe("age_band_mismatch");

		expect(
			v.safeParse(ClassEligibilityResultSchema, {
				childId: "child-1",
				festivalClassId: "class-ens-1",
				eligible: false,
				isEligible: false,
				reasonCode: "CLASS_NOT_AVAILABLE",
				message: "Blocked",
				ensembleBlocker: blockers[0],
			}).success,
		).toBe(true);
	});
});
