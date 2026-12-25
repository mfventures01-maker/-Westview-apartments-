/**
 * HOEOS Engine 01 + Engine 02 Verification Suite
 *
 * Tests against the real Engine 01 and Engine 02 modules while preserving
 * the original workbook file cleanly (backs up & restores on exit).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  adminListQrManifest,
  adminRotateQrToken,
  adminSetQrStatus,
  adminUpdateApartment,
  listPublicApartments,
  resolveQrToken,
} from '../server/engine01Qr.ts';
import {
  adminArchiveCategory,
  adminArchiveMenuItem,
  adminCreateCategory,
  adminCreateMenuItem,
  adminGetOverview,
  adminUpdateCategory,
  adminUpdateMenuItem,
  getPublicCatalogue,
  getPublicDepartments,
} from '../server/engine02Menu.ts';
import { readWorkbook, writeWorkbookAtomic } from '../server/sheetsAdapter.ts';
import type { StaffUserPublic } from '../src/types/hoeos.ts';

const WORKBOOK_PATH = path.resolve(process.cwd(), 'data/westview_workbook.json');
const actor: StaffUserPublic = {
  userId: 'STF-TEST',
  email: 'qa-verifier@westview.local',
  displayName: 'QA Verifier',
  role: 'super_admin',
};

async function run(): Promise<void> {
  // Snapshot existing workbook so QA test mutations never pollute production/live state
  readWorkbook();
  const backup = fs.readFileSync(WORKBOOK_PATH, 'utf8');
  let passed = 0;

  const check = async (name: string, fn: () => void | Promise<void>) => {
    await fn();
    passed += 1;
    console.log(`  PASS  ${name}`);
  };

  try {
    console.log('\n=== ENGINE 01: QR RESOLUTION & APARTMENT ROUTING ===');

    const manifest = adminListQrManifest();
    await check('Exactly five configured apartment destinations exist', () => {
      assert.equal(manifest.length, 5);
      const ids = manifest.map((m) => m.qrId).sort();
      assert.deepEqual(ids, ['WV-QR-001', 'WV-QR-002', 'WV-QR-003', 'WV-QR-004', 'WV-QR-005']);
      const tokenSet = new Set(manifest.map((m) => m.token));
      assert.equal(tokenSet.size, 5, 'All five QR tokens must be unique');
      for (const m of manifest) {
        assert.ok(m.token.length >= 12, 'Token must not be a short sequential number');
        assert.notEqual(m.token, m.qrId);
      }
    });

    await check('All five valid QR tokens resolve independently without cross-routing', () => {
      for (const entry of manifest) {
        const res = resolveQrToken(entry.token, { userAgent: 'QA-Test', referer: '' });
        assert.equal(res.ok, true);
        assert.equal(res.httpStatus, 200);
        assert.equal(res.result?.canonicalQrId, entry.qrId);
        assert.equal(res.result?.apartment.qrId, entry.qrId);
      }
    });

    await check('Boundary: empty token returns EMPTY_TOKEN (400)', () => {
      const res = resolveQrToken('', { userAgent: 'QA-Test', referer: '' });
      assert.equal(res.ok, false);
      assert.equal(res.httpStatus, 400);
      assert.equal(res.errorCode, 'EMPTY_TOKEN');
    });

    await check('Boundary: whitespace token returns MALFORMED_TOKEN (400)', () => {
      const res = resolveQrToken(` ${manifest[0].token} `, { userAgent: 'QA-Test', referer: '' });
      assert.equal(res.ok, false);
      assert.equal(res.httpStatus, 400);
      assert.equal(res.errorCode, 'MALFORMED_TOKEN');
    });

    await check('Boundary: malformed characters return MALFORMED_TOKEN (400)', () => {
      const res = resolveQrToken('invalid$token!@#', { userAgent: 'QA-Test', referer: '' });
      assert.equal(res.ok, false);
      assert.equal(res.httpStatus, 400);
      assert.equal(res.errorCode, 'MALFORMED_TOKEN');
    });

    await check('Boundary: case-folded lowercase token returns CASE_MISMATCH (404)', () => {
      const target = manifest.find((m) => m.token !== m.token.toLowerCase());
      if (target) {
        const res = resolveQrToken(target.token.toLowerCase(), { userAgent: 'QA-Test', referer: '' });
        assert.equal(res.ok, false);
        assert.equal(res.httpStatus, 404);
        assert.equal(res.errorCode, 'CASE_MISMATCH');
      }
    });

    await check('Boundary: nonexistent valid-format token returns NOT_FOUND (404)', () => {
      const res = resolveQrToken('NonExistentToken1234', { userAgent: 'QA-Test', referer: '' });
      assert.equal(res.ok, false);
      assert.equal(res.httpStatus, 404);
      assert.equal(res.errorCode, 'NOT_FOUND');
    });

    await check('Boundary: revoked token returns REVOKED_TOKEN (410) & re-activate works', async () => {
      const target = manifest[1];
      const revoked = await adminSetQrStatus(target.qrId, 'revoked', actor);
      assert.equal(revoked.readBackVerified, true);
      const res = resolveQrToken(target.token, { userAgent: 'QA-Test', referer: '' });
      assert.equal(res.ok, false);
      assert.equal(res.httpStatus, 410);
      assert.equal(res.errorCode, 'REVOKED_TOKEN');

      await adminSetQrStatus(target.qrId, 'active', actor);
      const res2 = resolveQrToken(target.token, { userAgent: 'QA-Test', referer: '' });
      assert.equal(res2.ok, true);
    });

    await check('Boundary: inactive apartment returns INACTIVE_APARTMENT (404)', async () => {
      const target = manifest[2];
      await adminUpdateApartment(target.apartmentId, { active: false }, actor);
      const res = resolveQrToken(target.token, { userAgent: 'QA-Test', referer: '' });
      assert.equal(res.ok, false);
      assert.equal(res.httpStatus, 404);
      assert.equal(res.errorCode, 'INACTIVE_APARTMENT');
      await adminUpdateApartment(target.apartmentId, { active: true }, actor);
    });

    await check('Boundary: missing apartment mapping returns MISSING_APARTMENT (404)', () => {
      const wb = readWorkbook();
      const target = wb.APARTMENT_QR_MANIFEST[3];
      const origAptId = target.apartmentId;
      target.apartmentId = 'WV-APT-MISSING';
      writeWorkbookAtomic(wb);

      const res = resolveQrToken(target.token, { userAgent: 'QA-Test', referer: '' });
      assert.equal(res.ok, false);
      assert.equal(res.httpStatus, 404);
      assert.equal(res.errorCode, 'MISSING_APARTMENT');

      const restoreWb = readWorkbook();
      restoreWb.APARTMENT_QR_MANIFEST[3].apartmentId = origAptId;
      writeWorkbookAtomic(restoreWb);
    });

    await check('Token rotation invalidates old token and resolves new token', async () => {
      const target = manifest[4];
      const oldToken = target.token;
      const rotated = await adminRotateQrToken(target.qrId, actor);
      assert.equal(rotated.readBackVerified, true);
      assert.notEqual(rotated.entry.token, oldToken);
      assert.equal(
        resolveQrToken(oldToken, { userAgent: 'QA-Test', referer: '' }).errorCode,
        'NOT_FOUND'
      );
      assert.equal(
        resolveQrToken(rotated.entry.token, { userAgent: 'QA-Test', referer: '' }).ok,
        true
      );
    });

    await check('Public apartments list returns exactly 5 with zero internal apartmentId leaked', () => {
      const list = listPublicApartments();
      assert.equal(list.length, 5);
      assert.equal('apartmentId' in list[0], false);
    });

    console.log('\n=== ENGINE 02: MENU CATALOGUE & ADMIN MANAGEMENT ===');

    await check('Initial departments are FOOD and DRINKS with zero fabricated items', () => {
      const depts = getPublicDepartments().data;
      assert.deepEqual(
        depts.map((d) => d.code),
        ['FOOD', 'DRINKS']
      );
      const foodCat = getPublicCatalogue('FOOD').data!;
      const drinksCat = getPublicCatalogue('DRINKS').data!;
      assert.equal(foodCat.items.length, 0);
      assert.equal(drinksCat.items.length, 0);
      assert.equal(foodCat.categories.length, 8);
      assert.equal(drinksCat.categories.length, 7);
    });

    await check('Category creation, update, read-back, and archiving work', async () => {
      const created = await adminCreateCategory(
        { departmentId: 'DEPT-FOOD', name: 'QA Tasting Category', publicationStatus: 'published' },
        actor
      );
      assert.equal(created.readBackVerified, true);

      const updated = await adminUpdateCategory(
        created.category.categoryId,
        { name: 'QA Updated Category' },
        actor
      );
      assert.equal(updated.category.name, 'QA Updated Category');

      await adminArchiveCategory(created.category.categoryId, actor);
      const foodAfter = getPublicCatalogue('FOOD').data!;
      assert.equal(
        foodAfter.categories.some((c) => c.categoryId === created.category.categoryId),
        false,
        'Archived category must not appear in public catalogue'
      );
    });

    await check('Menu item states, department isolation, cache invalidation, and archiving', async () => {
      const foodCat = getPublicCatalogue('FOOD').data!.categories[0];

      // Create unpublished item -> must NOT appear publicly
      const unpub = await adminCreateMenuItem(
        {
          departmentId: 'DEPT-FOOD',
          categoryId: foodCat.categoryId,
          name: 'QA Secret Draft Dish',
          price: 1000,
          publicationState: 'unpublished',
        },
        actor
      );
      assert.equal(unpub.readBackVerified, true);
      assert.equal(getPublicCatalogue('FOOD').data!.items.length, 0);

      // Publish item -> must immediately appear in FOOD after cache invalidation, NOT in DRINKS
      const pub = await adminUpdateMenuItem(
        unpub.item.itemId,
        { publicationState: 'published_available', price: 2500 },
        actor
      );
      assert.equal(pub.readBackVerified, true);
      const foodPub = getPublicCatalogue('FOOD').data!;
      const drinksPub = getPublicCatalogue('DRINKS').data!;
      assert.equal(foodPub.items.length, 1);
      assert.equal(foodPub.items[0].price, 2500);
      assert.equal(foodPub.items[0].isAvailable, true);
      assert.equal(drinksPub.items.length, 0, 'Cross-department contamination prohibited');

      // Mark published_unavailable -> appears with isAvailable: false
      await adminUpdateMenuItem(
        unpub.item.itemId,
        { publicationState: 'published_unavailable' },
        actor
      );
      const unavail = getPublicCatalogue('FOOD').data!;
      assert.equal(unavail.items[0].isAvailable, false);
      assert.equal(
        getPublicCatalogue('FOOD', { availableOnly: true }).data!.items.length,
        0
      );

      // Archive item -> disappears from public catalogue, preserved in overview
      await adminArchiveMenuItem(unpub.item.itemId, actor);
      assert.equal(getPublicCatalogue('FOOD').data!.items.length, 0);
      const ov = adminGetOverview();
      assert.equal(ov.archivedItems, 1);
    });

    await check('Cross-department category assignment is rejected', async () => {
      const drinksCat = getPublicCatalogue('DRINKS').data!.categories[0];
      await assert.rejects(
        () =>
          adminCreateMenuItem(
            {
              departmentId: 'DEPT-FOOD',
              categoryId: drinksCat.categoryId,
              name: 'Mismatched Item',
              price: 500,
              publicationState: 'published_available',
            },
            actor
          ),
        /does not belong to the selected department/
      );
    });

    await check('Unsafe javascript: media URL is rejected', async () => {
      const foodCat = getPublicCatalogue('FOOD').data!.categories[0];
      await assert.rejects(
        () =>
          adminCreateMenuItem(
            {
              departmentId: 'DEPT-FOOD',
              categoryId: foodCat.categoryId,
              name: 'Bad URL Item',
              price: 500,
              imageUrl: 'javascript:alert(1)',
              publicationState: 'unpublished',
            },
            actor
          ),
        /Image URL/
      );
    });

    console.log('\n=== DIGITAL GUEST REGISTRATION & PRIVACY CHECKS ===');
    const {
      adminCorrectRegistration,
      adminListRegistrations,
      adminReadIdDocument,
      adminUpdateRegistrationStatus,
      submitGuestRegistration,
    } = await import('../server/guestRegistration.ts');

    // Minimal valid 1x1 PNG buffer (proper magic bytes 89 50 4E 47...)
    const validPngDataUrl =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const spoofedPngDataUrl =
      'data:image/png;base64,' + Buffer.from('NOT_A_REAL_PNG_FILE_CONTENT').toString('base64');

    const basePayload = {
      qrId: 'WV-QR-001',
      lockedFromQr: true,
      stayDetails: {
        reservationNumber: 'RES-QA-01',
        reservationDate: '2026-12-24',
        checkInDate: '2026-12-25',
        checkInTime: '14:00',
        checkOutDate: '2026-12-28',
        apartmentNumber: '01',
        ratePerNight: null,
        adults: 2,
        children: 0,
      },
      guest: {
        surname: 'Okoro',
        firstName: 'Chidi',
        otherNames: '',
        title: 'Mr',
        gender: 'Male',
        dateOfBirth: '1990-05-12',
        maritalStatus: 'Single',
        nationality: 'Nigerian',
        stateOfOrigin: 'Delta',
        occupation: 'Engineer',
        phoneNumber: '+2348012345678',
        altPhoneWhatsapp: '',
        email: 'chidi@example.com',
        residentialAddress: '12 Sample Road',
        city: 'Sapele',
        stateProvince: 'Delta',
        country: 'Nigeria',
      },
      identification: {
        idType: 'National ID (NIN)',
        idNumber: '12345678901',
        dateIssued: '2022-01-01',
        expiryDate: '2032-01-01',
        nationalityOnId: 'Nigerian',
        photoMatchesGuest: 'Yes',
        visaPermitNumber: '',
      },
      idDocumentDataUrl: validPngDataUrl,
      idDocumentOriginalName: 'qa_nin.png',
      purposeOfVisit: {
        purposes: ['Business'],
        otherPurposeDetail: '',
        companyName: 'Delta Tech Ltd',
        companyAddress: 'Sapele',
      },
      nextOfKin: {
        fullName: 'Ada Okoro',
        relationship: 'Sister',
        phoneNumber: '+2348098765432',
        altPhone: '',
        contactAddress: '15 Sample Road, Sapele',
      },
      privacyConsentAccepted: true,
      declarationAccepted: true,
    };

    let createdRegId = '';
    let createdDocPath = '';

    await check('Rejects spoofed ID upload failing magic-byte verification', async () => {
      await assert.rejects(
        () => submitGuestRegistration({ ...basePayload, idDocumentDataUrl: spoofedPngDataUrl }),
        /does not match/
      );
    });

    await check('Rejects apartment tampering when lockedFromQr is true', async () => {
      await assert.rejects(
        () =>
          submitGuestRegistration({
            ...basePayload,
            stayDetails: { ...basePayload.stayDetails, apartmentNumber: '03' },
          }),
        /locked to your scanned QR code/
      );
    });

    await check('Rejects submission missing privacy or declaration consent', async () => {
      await assert.rejects(
        () => submitGuestRegistration({ ...basePayload, privacyConsentAccepted: false }),
        /consent/
      );
    });

    await check('Accepts valid 5-section registration and persists private ID file', async () => {
      const conf = await submitGuestRegistration(basePayload);
      assert.equal(conf.readBackVerified, true);
      assert.equal(conf.apartmentQrId, 'WV-QR-001');
      assert.equal(conf.numberOfNights, 3);
      assert.ok(conf.registrationRef.startsWith('WV-REG-'));
      createdRegId = conf.registrationId;
    });

    await check('Admin list hides raw stored filename and supports search/filter', () => {
      const results = adminListRegistrations({ search: 'Okoro', qrId: 'WV-QR-001' });
      assert.equal(results.length, 1);
      assert.equal(results[0].identification.hasDocument, true);
      assert.equal('documentStoredFilename' in results[0].identification, false);
    });

    await check('Staff status update, apartment reassignment & ID access are audited', async () => {
      await adminUpdateRegistrationStatus(createdRegId, 'verified', 'ID checked at desk', actor);
      const corrected = await adminCorrectRegistration(
        createdRegId,
        { qrId: 'WV-QR-002', reason: 'Guest moved to Apartment 02 by reception' },
        actor
      );
      assert.equal(corrected.readBackVerified, true);
      assert.equal(corrected.registration.qrId, 'WV-QR-002');
      assert.equal(corrected.registration.correctionHistory.length, 2);

      const doc = await adminReadIdDocument(createdRegId, actor);
      assert.equal(doc.mimeType, 'image/png');
      assert.ok(fs.existsSync(doc.filePath));
      createdDocPath = doc.filePath;

      const wbAfter = readWorkbook();
      assert.ok(
        wbAfter.AUDIT_LOGS.some((l) => l.action === 'ID_DOCUMENT_ACCESS' && l.targetId === createdRegId)
      );
    });

    // Cleanup temporary QA private ID file
    if (createdDocPath && fs.existsSync(createdDocPath)) {
      fs.unlinkSync(createdDocPath);
    }

    console.log(`\nALL ${passed} ENGINE & REGISTRATION CHECKS PASSED.\n`);
  } finally {
    // Restore original clean workbook snapshot
    fs.writeFileSync(WORKBOOK_PATH, backup, 'utf8');
  }
}

run().catch((err) => {
  console.error('TEST FAILURE:', err);
  process.exit(1);
});
