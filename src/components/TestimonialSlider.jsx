import { FaArrowLeft, FaArrowRight } from "react-icons/fa";
import "swiper/css";
import "swiper/css/autoplay";
import "swiper/css/navigation";
import { Autoplay, Navigation } from "swiper/modules";
import { Swiper, SwiperSlide } from "swiper/react";
import { useBranding } from "../context/BrandingContext";
import { DEFAULT_TESTIMONIALS } from "../../shared/siteContent.js";

const TestimonialSlider = () => {
  const { settings } = useBranding();
  const testData = settings.testimonials || {};
  // Sanitized server content always has items; DEFAULT_TESTIMONIALS is the fallback.
  const items = Array.isArray(testData.items) && testData.items.length > 0 ? testData.items : DEFAULT_TESTIMONIALS.items;

  return (
    <div data-aos="fade-right" className="my-16 max-w-6xl mx-auto px-4 sm:px-0">
      <h2 className="text-2xl sm:text-3xl md:text-4xl font-bold text-center text-gray-900 mb-8">
        {testData.title || "মানুষের অভিজ্ঞতা"}
      </h2>

      <div className="bg-white py-10 px-6 sm:px-10 rounded-3xl relative shadow-sm border border-gray-100">
        <Swiper
          modules={[Navigation, Autoplay]}
          navigation={{
            nextEl: ".button-next",
            prevEl: ".button-prev",
          }}
          autoplay={{
            delay: 4500,
            disableOnInteraction: false,
          }}
          loop={items.length > 1}
          className="mySwiper"
        >
          {items.map((item, idx) => (
            <SwiperSlide key={item.id || idx}>
              <div className="p-2 sm:p-6 w-full md:w-5/6 mx-auto text-left">
                {item.title && (
                  <h3 className="text-xl sm:text-2xl font-bold text-gray-900 mb-3">
                    {item.title}
                  </h3>
                )}
                <p className="text-gray-600 mb-6 text-sm sm:text-base md:text-lg leading-relaxed italic">
                  &ldquo;{item.message}&rdquo;
                </p>
                <div className="flex items-center gap-4">
                  <div className="w-12 h-12 rounded-full overflow-hidden shadow-sm border border-gray-100 shrink-0 bg-primary text-white flex items-center justify-center font-bold">
                    {item.image ? (
                      <img src={item.image} alt={item.name} loading="lazy" className="w-full h-full object-cover" />
                    ) : (
                      <span aria-hidden="true">{(item.name || "?").trim().charAt(0)}</span>
                    )}
                  </div>
                  <div>
                    <p className="font-semibold text-gray-800 text-sm sm:text-base">{item.name}</p>
                    <p className="text-xs sm:text-sm text-primary font-medium">
                      {item.role} {item.location ? `· ${item.location}` : ""}
                    </p>
                  </div>
                </div>
              </div>
            </SwiperSlide>
          ))}
        </Swiper>

        {/* Navigation buttons */}
        <div className="absolute bottom-6 right-6 md:bottom-10 md:right-10 flex z-20">
          <button
            type="button"
            aria-label="আগের রিভিউ"
            className="bg-primary hover:bg-emerald-600 p-3 rounded-full shadow-md cursor-pointer button-prev transition text-white"
          >
            <FaArrowLeft className="text-white text-sm" />
          </button>
          <button
            type="button"
            aria-label="পরের রিভিউ"
            className="bg-primary hover:bg-emerald-600 p-3 rounded-full shadow-md cursor-pointer button-next ml-3 transition text-white"
          >
            <FaArrowRight className="text-white text-sm" />
          </button>
        </div>
      </div>
    </div>
  );
};

export default TestimonialSlider;
