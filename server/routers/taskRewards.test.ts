import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getTaskEarnDashboard: vi.fn(),
  screenTaskTraffic: vi.fn(),
}));

vi.mock("../taskRewards", () => mocks);

import { taskRewardsRouter } from "./taskRewards";

const userCaller = () => taskRewardsRouter.createCaller({ user: { id: 42, role: "user" } } as never);
const adminCaller = () => taskRewardsRouter.createCaller({ user: { id: 1, role: "admin" } } as never);

describe("task rewards administrator access", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getTaskEarnDashboard.mockResolvedValue({ availableCredit: 0, pendingCredit: 0, tasks: [] });
    mocks.screenTaskTraffic.mockReturnValue(true);
  });

  it("denies dashboard and offerwall access to signed-in shoppers", async () => {
    await expect(userCaller().dashboard()).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(userCaller().offerwallSession({ provider: "TestProvider" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(mocks.getTaskEarnDashboard).not.toHaveBeenCalled();
    expect(mocks.screenTaskTraffic).not.toHaveBeenCalled();
  });

  it("retains dashboard access for administrators", async () => {
    await expect(adminCaller().dashboard()).resolves.toEqual({ availableCredit: 0, pendingCredit: 0, tasks: [] });
    expect(mocks.getTaskEarnDashboard).toHaveBeenCalledWith(1);
  });

  it("keeps offerwall sessions disabled even for administrators until a provider is configured", async () => {
    await expect(adminCaller().offerwallSession({ provider: "TestProvider" })).resolves.toMatchObject({
      provider: "TestProvider",
      userId: 1,
      subId: "1",
      enabled: false,
    });
  });
});
