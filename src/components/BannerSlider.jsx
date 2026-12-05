import "swiper/css";
import "swiper/css/navigation";
import "swiper/css/pagination";
import "swiper/css/autoplay";
import { Autoplay, Navigation, Pagination } from "swiper/modules";
import { Swiper, SwiperSlide } from "swiper/react";
import { Link } from "react-router-dom";
import { DEFAULT_SLIDES, useBranding } from "../context/BrandingContext";

const BannerSlider = () => {
  const { settings } = useBranding();
  const slides = settings?.heroSlides?.length ? settings.heroSlides : DEFAULT_SLIDES;
  const delayMs = Math.max(1, Number(settings?.sliderAutoplayDelay) || 5) * 1000;
  const defaultFoundation = settings?.foundationName || "আল আহসান ফাউন্ডেশন বাংলাদেশ";

  return (
    <div className="carousel-container" data-aos="fade-down">
      <Swiper
        key={`banner-swiper-${delayMs}-${slides.length}`}
        modules={[Navigation, Pagination, Autoplay]}
        navigation
        pagination={{ clickable: true }}
        autoplay={{ delay: delayMs, disableOnInteraction: false }}
        loop={slides.length > 1}
        className="mySwiper rounded-3xl mb-12 overflow-hidden shadow-lg border border-gray-100"
      >
        {slides.map((slide, index) => {
          const isInternal = slide.buttonLink?.startsWith("/") && !slide.buttonLink.startsWith("//");
          const targetLink = slide.buttonLink && !slide.buttonLink.includes("donate") ? slide.buttonLink : "/namaz";
          const bgImage = slide.image || DEFAULT_SLIDES[index % DEFAULT_SLIDES.length].image;
          const foundation = slide.foundationName || defaultFoundation;

          return (
            <SwiperSlide key={slide.id || index}>
              <div
                className="relative w-full h-[440px] sm:h-[480px] md:h-[520px] lg:h-[560px] bg-cover bg-center transition-all duration-500"
                style={{ backgroundImage: `url(${bgImage})` }}
              >
                {/* 2-Color Clean Dark Overlay */}
                <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/50 to-black/40 flex flex-col items-center justify-center text-center text-white p-6 sm:p-10">
                  {/* Foundation Name Badge */}
                  <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-white/15 backdrop-blur-md text-white text-xs sm:text-sm font-semibold tracking-wide mb-4 border border-white/20 shadow-sm">
                    <span>{foundation}</span>
                  </div>

                  {/* Portal Heading */}
                  <h1 className="text-2xl sm:text-4xl md:text-5xl font-extrabold tracking-tight drop-shadow-md max-w-4xl leading-tight">
                    {slide.heading || "আল-আহসান নামাজ পোর্টাল"}
                  </h1>

                  {/* Description */}
                  <p className="mt-4 text-sm sm:text-base md:text-lg max-w-2xl text-white/90 drop-shadow leading-relaxed font-normal">
                    {slide.description}
                  </p>

                  {/* Action Button (Theme Primary Color) */}
                  {slide.buttonLabel && (
                    isInternal ? (
                      <Link
                        to={targetLink}
                        className="mt-6 px-7 py-3 bg-primary hover:bg-emerald-600 rounded-xl text-white font-semibold shadow-md transition-all duration-200 inline-flex items-center gap-2"
                      >
                        {slide.buttonLabel}
                      </Link>
                    ) : (
                      <a
                        href={targetLink}
                        className="mt-6 px-7 py-3 bg-primary hover:bg-emerald-600 rounded-xl text-white font-semibold shadow-md transition-all duration-200 inline-flex items-center gap-2"
                      >
                        {slide.buttonLabel}
                      </a>
                    )
                  )}
                </div>
              </div>
            </SwiperSlide>
          );
        })}
      </Swiper>
    </div>
  );
};

export default BannerSlider;
