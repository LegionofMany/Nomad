import { classifyAddress, wrongNetworkWarning } from "../sendSafety";

const ETH = "0x569e610D4b6a98E73ccF5382F42619A765Ea52F8";
const BTC_TEST = "tb1q37dp56lkadvyddfpdgs550z8026g78smyajjju";

describe("Ethereum Sepolia send checks", () => {
  it("accepts an Ethereum address when Ethereum is selected", () => {
    expect(classifyAddress(ETH)).toBe("ethereum");
    expect(wrongNetworkWarning(ETH, "ethereum")).toBeNull();
  });

  it("warns when a Bitcoin address is typed while Ethereum is selected", () => {
    expect(wrongNetworkWarning(BTC_TEST, "ethereum")).toMatch(/Bitcoin address/);
  });

  it("still warns when an Ethereum address is typed while Bitcoin is selected", () => {
    expect(wrongNetworkWarning(ETH, "bitcoin-test")).toMatch(/Ethereum address/);
  });

  it("stays quiet for text that is not yet an address", () => {
    expect(wrongNetworkWarning("0x12", "ethereum")).toBeNull();
  });
});
