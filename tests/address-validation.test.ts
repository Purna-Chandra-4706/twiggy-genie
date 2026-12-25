import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  detectLocalityCityMismatch,
  extractIndianPincode,
  findCityForCoords,
  findCityForPincode,
  validateCoordsWithinCity,
  validatePincodeForCity,
} from "../lib/address-validation";

describe("address-validation", () => {
  it("extracts 6-digit Indian pincodes", () => {
    assert.equal(extractIndianPincode("100 Feet Road, Indiranagar 560038"), "560038");
    assert.equal(extractIndianPincode("Flat 4B, Gachibowli, 500032"), "500032");
    assert.equal(extractIndianPincode("No pincode here"), null);
  });

  it("enforces pincode prefixes for all 6 cities", () => {
    assert.equal(validatePincodeForCity("Indiranagar 560038", "Bengaluru").valid, true);
    assert.equal(validatePincodeForCity("Devanahalli 562110", "Bengaluru").valid, true);
    assert.equal(validatePincodeForCity("Gachibowli 500032", "Bengaluru").valid, false);

    assert.equal(validatePincodeForCity("Andheri West 400053", "Mumbai").valid, true);
    assert.equal(validatePincodeForCity("Andheri 560001", "Mumbai").valid, false);

    assert.equal(validatePincodeForCity("Connaught Place 110001", "Delhi").valid, true);
    assert.equal(validatePincodeForCity("Saket 400001", "Delhi").valid, false);

    assert.equal(validatePincodeForCity("Gachibowli 500032", "Hyderabad").valid, true);
    assert.equal(validatePincodeForCity("Outer Ring 501501", "Hyderabad").valid, true);
    assert.equal(validatePincodeForCity("Patancheru 502319", "Hyderabad").valid, true);
    assert.equal(validatePincodeForCity("Gachibowli 560038", "Hyderabad").valid, false);

    assert.equal(validatePincodeForCity("Adyar 600020", "Chennai").valid, true);
    assert.equal(validatePincodeForCity("Adyar 500001", "Chennai").valid, false);

    assert.equal(validatePincodeForCity("Kothrud 411038", "Pune").valid, true);
    assert.equal(validatePincodeForCity("Lonavala border 412101", "Pune").valid, true);
    assert.equal(validatePincodeForCity("Kothrud 400001", "Pune").valid, false);
  });

  it("catches Bengaluru + Gachibowli (Hyderabad) mismatch even without pincode", () => {
    const res = detectLocalityCityMismatch("Plot 12, Gachibowli main road", "Bengaluru");
    assert.equal(res.valid, false);
    assert.equal(res.matchedCity, "Hyderabad");
    assert.match(res.error ?? "", /Hyderabad/i);

    const ok = detectLocalityCityMismatch("Plot 12, Gachibowli main road", "Hyderabad");
    assert.equal(ok.valid, true);

    const explicitCity = detectLocalityCityMismatch("MG Road, Hyderabad", "Bengaluru");
    assert.equal(explicitCity.valid, false);
    assert.equal(explicitCity.matchedCity, "Hyderabad");
  });

  it("enforces 40 km radius around city centre", () => {
    // Indiranagar (~5 km from Bengaluru centre) -> OK
    assert.equal(validateCoordsWithinCity(12.9784, 77.6408, "Bengaluru").valid, true);
    // Gachibowli (~500 km from Bengaluru centre) -> REJECT
    const hybInBlr = validateCoordsWithinCity(17.4401, 78.3489, "Bengaluru");
    assert.equal(hybInBlr.valid, false);
    assert.match(hybInBlr.error ?? "", /40 km/i);
    // Gachibowli (~12 km from Hyderabad centre) -> OK
    assert.equal(validateCoordsWithinCity(17.4401, 78.3489, "Hyderabad").valid, true);
  });

  it("maps coordinates and pincodes to the correct served city or null if not served", () => {
    assert.equal(findCityForCoords(12.9357, 77.6241)?.city, "Bengaluru");
    assert.equal(findCityForCoords(17.4401, 78.3489)?.city, "Hyderabad");
    // Jaipur (~260 km from Delhi) -> not served
    assert.equal(findCityForCoords(26.9124, 75.7873), null);

    assert.equal(findCityForPincode("500032"), "Hyderabad");
    assert.equal(findCityForPincode("560034"), "Bengaluru");
    assert.equal(findCityForPincode("302001"), null);
  });

  it("catches typo variants like gacchibowli, secendrabad under Bengaluru", () => {
    const res = detectLocalityCityMismatch("gacchibowli, secendrabad", "Bengaluru");
    assert.equal(res.valid, false);
    assert.equal(res.matchedCity, "Hyderabad");
  });
});
