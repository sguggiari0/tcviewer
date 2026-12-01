#pragma once
#include <cmath>
#include <cstdint>

#define VEC_EPSILON 1e-6f

namespace math {

/// A minimal 3D vector.
template <typename T = float>
struct Vec3 {
    T x{}, y{}, z{};

    constexpr Vec3() = default;
    constexpr Vec3(T x, T y, T z) : x(x), y(y), z(z) {}

    constexpr Vec3 operator+(const Vec3& o) const { return {x + o.x, y + o.y, z + o.z}; }
    constexpr T dot(const Vec3& o) const { return x * o.x + y * o.y + z * o.z; }
    T length() const { return std::sqrt(dot(*this)); }

    bool nearlyEquals(const Vec3& o) const {
        return std::fabs(x - o.x) < VEC_EPSILON && std::fabs(y - o.y) < VEC_EPSILON;
    }
};

enum class Axis : std::uint8_t { X, Y, Z };

}  // namespace math
