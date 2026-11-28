const express = require('express');
const authenticate = require('../middleware/authenticate');
const c = require('../controllers/couponController');

const router = express.Router();
router.post('/:storeId/validate', c.validateCoupon); // public (guest checkout)
router.get('/:storeId/coupons', authenticate, c.listCoupons);
router.post('/:storeId/coupons', authenticate, c.createCoupon);
router.put('/:storeId/coupons/:couponId', authenticate, c.updateCoupon);
router.delete('/:storeId/coupons/:couponId', authenticate, c.deleteCoupon);

module.exports = router;
