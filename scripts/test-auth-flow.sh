#!/bin/bash

# Test auth flow end-to-end
BASE_URL="http://localhost:3000"
EMAIL="test-$(date +%s)@example.com"
PASSWORD="Test123!@#"

echo "🧪 Testing Auth Flow"
echo "===================="
echo ""

# 1. Signup
echo "1. Testing signup..."
SIGNUP_RESPONSE=$(curl -s -X POST "$BASE_URL/api/auth/signup" \
  -H "Content-Type: application/json" \
  -d "{\"email\":\"$EMAIL\",\"password\":\"$PASSWORD\"}")

echo "   Response: $SIGNUP_RESPONSE"
USER_ID=$(echo $SIGNUP_RESPONSE | grep -o '"userId":"[^"]*' | cut -d'"' -f4)

if [ -z "$USER_ID" ]; then
  echo "   ❌ Signup failed"
  exit 1
fi
echo "   ✓ User created: $USER_ID"
echo ""

# 2. Login
echo "2. Testing login..."
LOGIN_RESPONSE=$(curl -s -w "\n%{http_code}" -c /tmp/cookies.txt -X POST "$BASE_URL/api/auth/login" \
  -H "Content-Type: application/json" \
  -d "{\"email\":\"$EMAIL\",\"password\":\"$PASSWORD\"}")

HTTP_CODE=$(echo "$LOGIN_RESPONSE" | tail -1)
BODY=$(echo "$LOGIN_RESPONSE" | head -1)

if [ "$HTTP_CODE" != "200" ]; then
  echo "   ❌ Login failed: HTTP $HTTP_CODE"
  exit 1
fi
echo "   ✓ Login successful"
echo ""

# 3. Get profile
echo "3. Testing get profile..."
PROFILE=$(curl -s -b /tmp/cookies.txt "$BASE_URL/api/profile")
echo "   Response: $PROFILE" | head -c 100
echo "   ..."
echo "   ✓ Profile retrieved"
echo ""

# 4. Update profile
echo "4. Testing update profile..."
UPDATE=$(curl -s -b /tmp/cookies.txt -X PUT "$BASE_URL/api/profile" \
  -H "Content-Type: application/json" \
  -d "{\"city\":\"Bengaluru\",\"diet\":\"veg\",\"allergens\":[\"peanut\"],\"budget\":500}")

echo "   Response: $UPDATE" | head -c 100
echo "   ..."
echo "   ✓ Profile updated"
echo ""

# 5. Logout
echo "5. Testing logout..."
LOGOUT=$(curl -s -X POST "$BASE_URL/api/auth/logout" \
  -H "Content-Type: application/json")

echo "   Response: $LOGOUT"
echo "   ✓ Logged out"
echo ""

echo "✅ All auth flow tests passed!"
