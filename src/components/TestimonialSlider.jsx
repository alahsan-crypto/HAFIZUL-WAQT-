import { FaArrowLeft, FaArrowRight } from "react-icons/fa";
import "swiper/css";
import "swiper/css/autoplay";
import "swiper/css/navigation";
import { Autoplay, Navigation } from "swiper/modules";
import { Swiper, SwiperSlide } from "swiper/react";
import { useBranding } from "../context/BrandingContext";

const TestimonialSlider = () => {
  const { settings } = useBranding();
  const testData = settings.testimonials || {};
  const items = Array.isArray(testData.items) && testData.items.length > 0 ? testData.items : [
    {
      id: 1,
      name: "মুহাম্মদ আব্দুল্লাহ",
      role: "নিয়মিত ব্যবহারকারী",
      image: "https://i.ibb.co.com/XZdP5hF/2023-05-15-1.jpg",
      message: "প্রতি ওয়াক্ত নামাজের সঠিক সময় জানতে এই পোর্টালটি অসাধারণ। বিশেষ করে জামাতের ক্যালেন্ডার ও ওয়াক্তের রিমাইন্ডার খুব উপকারে আসে।",
      location: "ঢাকা",
      title: "নির্ভুল সময় ও জামাতের রিমাইন্ডার",
    },
    {
      id: 2,
      name: "তানভীর আহমেদ",
      role: "ব্যবহারকারী",
      image: "https://i.ibb.co.com/931fDV3/pexels-photo-749091.webp",
      message: "মসজিদে জামাত ধরার জন্য সঠিক সময়সূচি এবং ব্যক্তিগত নামাজ ট্র্যাকার আমার নিয়মিত ইবাদতে দারুণ শৃঙ্খলা এনে দিয়েছে।",
      location: "চট্টগ্রাম",
      title: "দৈনন্দিন নামাজ ট্র্যাকিংয়ে স্বাচ্ছন্দ্য",
    },
    {
      id: 3,
      name: "মাহমুদুর রহমান",
      role: "ব্যবহারকারী",
      image: "https://i.ibb.co.com/tZc6dPW/pexels-1844773-3426975.webp",
      message: "সহজ ও নির্ভরযোগ্য নামাজ পোর্টাল। পরিবারের সবার সাথে নামাজের সময়সূচি ও ক্যালেন্ডার দেখার জন্য এটি আমাদের প্রথম পছন্দ।",
      location: "সিলেট",
      title: "পরিবারের সবার জন্য উপযোগী",
    },
  ];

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
                  <div className="w-12 h-12 rounded-full overflow-hidden shadow-sm border border-gray-100 shrink-0">
                    <img
                      src={item.image || "https://i.ibb.co.com/XZdP5hF/2023-05-15-1.jpg"}
                      alt={item.name}
                      className="w-full h-full object-cover"
                    />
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

        {/* Navigation Buttons (Primary Blue Theme) */}
        <div className="absolute bottom-6 right-6 md:bottom-10 md:right-10 flex z-20">
          <button
            aria-label="Previous"
            className="bg-primary hover:bg-blue-600 p-3 rounded-full shadow-md cursor-pointer button-prev transition text-white"
          >
            <FaArrowLeft className="text-white text-sm" />
          </button>
          <button
            aria-label="Next"
            className="bg-primary hover:bg-blue-600 p-3 rounded-full shadow-md cursor-pointer button-next ml-3 transition text-white"
          >
            <FaArrowRight className="text-white text-sm" />
          </button>
        </div>
      </div>
    </div>
  );
};

export default TestimonialSlider;
